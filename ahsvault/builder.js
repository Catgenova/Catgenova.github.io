// AH Vault kit builder: edit a hero's three skills, passive and positional,
// and watch two number lines (Power at level 1 and at max level) against the
// targets for its star level. Kits are saved to the Sheet's Kits tab.
(function () {
  "use strict";
  let V, R, root = null, kits = null, hero = "", kit = null, saved = "", busy = false, loadedAt = "";
  const openUp = new Set(); // upgrade panels left open across redraws
  // How each skill is shown in a fight (the Sheet's Fx tab; the game's docs/SKILL-VFX.md). Looks only, saved apart
  // from the kit, so changing one is never a balance change. "Default" leaves the choice to the game.
  let fxAll = [], fx = {}, fxSaved = "{}";
  const openFx = new Set();
  const FX = {
    delivery: [["melee", "Melee: dashes to the target"], ["projectile", "Projectile: a shot flies to it"], ["beam", "Beam: a line to the target"],
      ["at-target", "At the target: appears on it"], ["allies", "Allies: a pulse to each ally"], ["self", "Self: an aura on the caster"]],
    windup: [["glow", "Glow"], ["charge", "Charge up"], ["none", "None"]],
    shape: [["orb", "Orb"], ["shard", "Shard"], ["arrow", "Arrow"], ["bolt", "Bolt"], ["blob", "Blob"], ["feather", "Feather"], ["star", "Star"]],
    trail: [["motes", "Motes"], ["streak", "Streak"], ["none", "None"]],
    impact: [["burst", "Burst"], ["slash", "Slash"], ["slam", "Slam"], ["splash", "Splash"], ["ring", "Ring"], ["pillar", "Pillar"], ["mist", "Mist"], ["shards", "Shards"]],
    extras: [["shake", "Screen shake"], ["tint", "Screen tint"]],
  };
  const PARTS = [["s1", "Skill 1"], ["s2", "Skill 2"], ["s3", "Skill 3"], ["passive", "Passive"], ["positional", "Positional"]];
  const COLORS = { s1: "c1", s2: "c2", s3: "c3", passive: "c4", positional: "c5" };

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const n0 = (x) => (Math.round(x * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const chars = () => ((V.state() && V.state().characters) || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  // A boss stage (b-001-2, from the Bosses tab) is built here like a hero: its kit is kept on the boss's row, not the
  // Kits tab, it has no star budget to answer to, and no skill icons or battle effects of its own yet.
  const isBoss = (id) => /^b-\d{3,6}-[123]$/.test(String(id));
  const bossStages = () => ((V.state() && V.state().bosses) || []).flatMap((b) => [1, 2, 3].map((n) =>
    ({ id: `${b.id}-${n}`, name: `${b.name || b.id} · stage ${n}`, stars: 5, class: "", boss: b.id, stage: n, kit: (b.kits || [])[n - 1] || null, updated: b.updated })));
  const bossKits = () => bossStages().filter((x) => x.kit).map((x) => ({ char: x.id, name: x.name, stars: 5, kit: x.kit, updated: x.updated, updatedBy: "" }));
  const charOf = (id) => chars().find((c) => c.id === id) || (isBoss(id) ? bossStages().find((c) => c.id === id) : undefined);
  // A save is identified by its time and who made it: times are whole seconds,
  // so two people saving in the same second still count as different saves.
  const stampOf = (rec) => (rec ? `${rec.updated}|${rec.updatedBy}` : "");
  const dirty = () => kit && (JSON.stringify(kit) !== saved || JSON.stringify(fx) !== fxSaved);

  function blank(stars) {
    return {
      stars: Number(stars) || 3,
      skills: {
        s1: { name: "", cooldown: 0, effects: [{ attr: "damage", params: { mult: 100 }, target: "enemy" }] },
        s2: { name: "", cooldown: 4, effects: [] },
        s3: { name: "", cooldown: 6, effects: [] },
      },
      passive: { name: "", trigger: "always-on", effects: [] },
      positional: { name: "", trigger: "always-on", effects: [] },
    };
  }
  const partOf = (k) => (k === "passive" || k === "positional" ? kit[k] : kit.skills[k]);
  const fielded = (k) => !k.startsWith("s") || (R.SLOTS_BY_STARS[kit.stars] || []).includes(k);

  async function mount(el, opts) {
    V = window.Vault; R = window.Rubric;
    root = el;
    root.innerHTML = `<p class="muted"><span class="spinner"></span> Loading kits…</p>`;
    // Always the latest: someone else may have saved since this page loaded.
    try { kits = (await V.api("/api/kits")).kits; const st = V.state(); if (st) st.kits = kits; kits = kits.concat(bossKits()); }
    catch (e) { if (root) root.innerHTML = `<div class="panel">Couldn't load saved kits: ${esc(e.message)}</div>`; return; }
    // The skills' battle effects: without them (an older worker) the builder still opens, on the defaults.
    try { fxAll = (await V.api("/api/fx")).fx || []; } catch { fxAll = []; }
    if (!sheets.length) try { sheets = (await (await fetch("fx-sheets.json?v=1")).json()).sheets || []; } catch { sheets = []; }
    if (!root) return;
    open(opts.hero || hero || "");
  }
  function unmount() { root = null; }

  function open(id) {
    hero = id && charOf(id) ? id : "";
    const c = charOf(hero);
    const have = hero && kits.find((k) => k.char === hero && k.kit);
    const rec0 = hero && kits.find((k) => k.char === hero);
    loadedAt = stampOf(rec0);
    kit = have ? clone(have.kit) : blank(c ? c.stars : 3);
    for (const k of ["s1", "s2", "s3"]) kit.skills[k] = kit.skills[k] || blank(kit.stars).skills[k];
    kit.passive = kit.passive || blank().passive;
    kit.positional = kit.positional || blank().positional;
    // The hero's own row, from its class; a new kit's positional starts there.
    const home = c ? R.rowOfClass(c.class) : "", homeRole = c ? R.roleOfClass(c.class) : "";
    if (home) kit.home = home; else delete kit.home;
    if (homeRole) kit.homeRole = homeRole; else delete kit.homeRole;
    if (!have && homeRole && !kit.positional.role) setRole(kit.positional, homeRole);
    saved = JSON.stringify(kit);
    const haveFx = hero && fxAll.find((x) => x.char === hero);
    fx = haveFx && haveFx.fx ? clone(haveFx.fx) : {};
    fxSaved = JSON.stringify(fx);
    render();
  }

  // ------------------------------------------------------------ battle effects
  const fxOf = (k) => fx[k] || {};
  const fxDirty = () => JSON.stringify(fx) !== fxSaved;
  const fxSel = (k, path, list, val) => `<select data-fx="${path}" aria-label="${path}"><option value="">Default</option>${list.map(([v, l]) => `<option value="${v}"${val === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  // The drawn sheets the game has (fx-sheets.json, written by the Unity project's Tools/import-pvfx.mjs), by family.
  let sheets = [];
  const fxSheetSel = (path, val) => {
    const fams = [...new Set(sheets.map((x) => x.family))];
    const known = !val || sheets.some((x) => x.id === val);
    return `<select data-fx="${path}" aria-label="${path}"><option value="">None: the code-built look</option>${known ? "" : `<option value="${esc(val)}" selected>${esc(val)}</option>`}${fams.map((f) =>
      `<optgroup label="${esc(f)}">${sheets.filter((x) => x.family === f).map((x) => `<option value="${esc(x.id)}"${val === x.id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</optgroup>`).join("")}</select>`;
  };
  // The skill's preview clip: a GIF of it as the game plays it against training dummies, rendered from the Unity
  // project (Tools/skill-gifs.sh) and uploaded with the export key. It shows the saved kit and effects of that day.
  function clipBox(k) {
    const a = hero ? V.assetsOf(hero)["fx_" + k] : null, clip = a && a.clip;
    if (!clip) return `<div class="bl-up"><p class="muted small">No battle preview rendered for this skill yet.</p>${hero && !isBoss(hero) ? V.clipAskHTML(hero) : ""}</div>`;
    const stale = V.clipStale(hero, clip);
    return `<details class="bl-up bl-clip" open>
      <summary>Battle preview · <b>${esc(new Date(clip.modifiedTime).toLocaleDateString())}</b> ${stale ? `<b class="clip-stale">out of date</b> <span class="muted">the kit or its effects were saved after this clip was made</span>` : `<span class="muted">the skill as the game played it that day, against training dummies</span>`}</summary>
      <img class="bl-clipimg" alt="A clip of ${esc(kit.skills[k] && kit.skills[k].name || k)} in a fight" data-iconimg="${esc(clip.id)}">${V.clipAskHTML(hero)}</details>`;
  }
  function fxPanel(k) {
    const r = fxOf(k), pr = r.projectile || {}, im = r.impact || {}, ca = r.cast || {};
    const set = Object.keys(r).length;
    return `<details class="bl-up bl-fx" data-fxp="${k}"${openFx.has(k) ? " open" : ""}>
      <summary>Battle effects · <b>${set ? "custom" : "default"}</b> <span class="muted">how this skill looks in a fight; never what it does</span></summary>
      <div class="bl-fxgrid">
        <label>Delivery ${fxSel(k, "delivery", FX.delivery, r.delivery)}</label>
        <label>Wind-up ${fxSel(k, "windup", FX.windup, r.windup)}</label>
        <label>Shot shape ${fxSel(k, "projectile.shape", FX.shape, pr.shape)}</label>
        <label>Shot trail ${fxSel(k, "projectile.trail", FX.trail, pr.trail)}</label>
        <label>Impact ${fxSel(k, "impact.shape", FX.impact, im.shape)}</label>
        <label>Drawn cast ${fxSheetSel("cast.sheet", ca.sheet)}</label>
        <label>Drawn shot ${fxSheetSel("projectile.sheet", pr.sheet)}</label>
        <label>Drawn impact ${fxSheetSel("impact.sheet", im.sheet)}</label>
        <label>Size <input type="number" data-fx="size" min="0.5" max="2" step="0.1" placeholder="1" value="${esc(r.size === undefined ? "" : r.size)}"></label>
        <label title="The frame of this skill's own animation (0 is the first) on which the effect leaves the hero: the shot is thrown, the pulse goes out, the blow lands. The game waits for that frame and plays the animation through. Empty: the effect opens as the animation starts.">Release frame <input type="number" data-fx="release" min="0" max="240" step="1" placeholder="none" value="${esc(r.release === undefined ? "" : r.release)}"></label>
        <label>Colour <input type="color" data-fx="color" value="${esc(r.color || "#ffffff")}"${r.color ? "" : " disabled"}>
          <span class="bl-fxel"><input type="checkbox" data-fxelement${r.color ? "" : " checked"}> the hero's element</span></label>
        <label>Second colour <input type="color" data-fx="color2" value="${esc(r.color2 || "#ffffff")}"${r.color2 ? "" : " disabled"}>
          <span class="bl-fxel"><input type="checkbox" data-fxnone2${r.color2 ? "" : " checked"}> none</span></label>
        <span class="bl-fxex">${FX.extras.map(([v, l]) => `<label><input type="checkbox" data-fxextra="${v}"${(r.extras || []).includes(v) ? " checked" : ""}> ${esc(l)}</label>`).join("")}</span>
      </div>
      <div class="bl-upbar">
        <button type="button" class="tiny primary" data-fxsave${hero && !isBoss(hero) ? "" : " disabled"}>Save effects</button>
        <button type="button" class="tiny" data-fxclear${set ? "" : " disabled"}>Back to default</button>
        <span class="muted small" data-fxstate>${isBoss(hero) ? "Battle effects aren't kept for boss stages yet." : hero ? (fxDirty() ? "Unsaved changes." : "") : "Pick a hero to save effects."}</span>
      </div>
    </details>`;
  }
  function fxPut(k, path, value) {
    const r = fx[k] || (fx[k] = {});
    const [a, b] = path.split(".");
    if (b) { const o = r[a] || (r[a] = {}); if (value === "" || value === undefined) delete o[b]; else o[b] = value; if (!Object.keys(o).length) delete r[a]; }
    else if (value === "" || value === undefined) delete r[a]; else r[a] = value;
    if (!Object.keys(r).length) delete fx[k];
  }
  function wireFx(card, k) {
    const box = card.querySelector(".bl-fx");
    if (!box) return;
    box.addEventListener("toggle", () => { if (box.open) openFx.add(k); else openFx.delete(k); });
    const note = () => { const s = box.querySelector("[data-fxstate]"); if (s && hero) s.textContent = fxDirty() ? "Unsaved changes." : ""; box.querySelector("[data-fxclear]").disabled = !fx[k]; box.querySelector("summary b").textContent = fx[k] ? "custom" : "default"; };
    for (const el of box.querySelectorAll("[data-fx]")) {
      el.addEventListener("input", () => {
        const f = el.dataset.fx;
        if (f === "size") { const n = Number(el.value); fxPut(k, f, el.value === "" || !Number.isFinite(n) ? "" : Math.min(2, Math.max(0.5, n))); }
        else if (f === "release") { const n = Number(el.value); fxPut(k, f, el.value === "" || !Number.isInteger(n) || n < 0 ? "" : Math.min(240, n)); }
        else fxPut(k, f, el.value);
        note();
      });
    }
    const colour = (flag, field) => {
      const tick = box.querySelector(flag), pick = box.querySelector(`[data-fx="${field}"]`);
      tick.addEventListener("change", () => { pick.disabled = tick.checked; fxPut(k, field, tick.checked ? "" : pick.value); note(); });
    };
    colour("[data-fxelement]", "color"); colour("[data-fxnone2]", "color2");
    for (const el of box.querySelectorAll("[data-fxextra]")) {
      el.addEventListener("change", () => {
        const on = [...box.querySelectorAll("[data-fxextra]")].filter((x) => x.checked).map((x) => x.dataset.fxextra);
        fxPut(k, "extras", on.length ? on : ""); note();
      });
    }
    box.querySelector("[data-fxclear]").onclick = () => { delete fx[k]; rerender(k); };
    box.querySelector("[data-fxsave]").onclick = saveFx;
  }
  async function saveFx() {
    if (!hero || busy) return;
    busy = true;
    try {
      const r = await V.api(`/api/fx/${encodeURIComponent(hero)}`, { method: "PUT", json: { fx } });
      fxAll = fxAll.filter((x) => x.char !== hero).concat([r.fx]);
      const st = V.state(); if (st) (st.fxStamps = st.fxStamps || {})[hero] = r.fx.updated; // its clips are now older than its recipes
      fx = clone(r.fx.fx); fxSaved = JSON.stringify(fx);
      V.toast(`Saved ${charOf(hero).name}'s battle effects`);
      busy = false;
      for (const s of root.querySelectorAll("[data-fxstate]")) s.textContent = "";
    } catch (e) { busy = false; V.toast(e.message, true); }
  }

  // ------------------------------------------------------------ render
  function render() {
    if (!root) return;
    const c = charOf(hero);
    const rec = hero && kits.find((k) => k.char === hero);
    root.innerHTML = `<section class="sk-sec bl">
      <h2>Kit builder</h2>
      <div class="bl-bar">
        <div><label for="blh">Hero</label>
          <select id="blh"><option value="">Scratch kit (not saved)</option>${chars().map((x) => `<option value="${esc(x.id)}"${x.id === hero ? " selected" : ""}>${esc(x.name)} · ${x.stars}★${kits.some((k) => k.char === x.id) ? " · built" : ""}</option>`).join("")}${bossStages().length ? `<optgroup label="Bosses">${bossStages().map((x) => `<option value="${esc(x.id)}"${x.id === hero ? " selected" : ""}>${esc(x.name)}${x.kit ? " · built" : ""}</option>`).join("")}</optgroup>` : ""}</select></div>
        <div><label for="bls">Stars</label>
          <select id="bls">${[1, 2, 3, 4, 5].map((s) => `<option value="${s}"${s === kit.stars ? " selected" : ""}>${s}★</option>`).join("")}</select></div>
        <div class="bl-acts">
          <button id="blstart" type="button">Start over</button>
          <button id="blsave" class="primary" type="button"${hero ? "" : " disabled"}>Save kit</button>
        </div>
      </div>
      <p class="muted small" id="blstate">${c && c.boss ? `A boss stage: the score is shown for comparison only, a boss answers to no star budget. <a href="#/bosses/${esc(c.boss)}">Back to the boss</a>. ` : c && c.stars !== kit.stars ? `${esc(c.name)} is ${c.stars}★ on the Characters tab; this kit is scored as ${kit.stars}★. ` : ""}${rec ? (rec.updatedBy ? `Saved by ${esc(rec.updatedBy.split("@")[0])}, ${esc(new Date(rec.updated).toLocaleString())}.` : "Saved.") : hero ? "Not built yet." : "Pick a hero to save this kit to them."}</p>
      <div class="bl-score" id="blscore"></div>
      <div id="blres">${resPanel()}</div>
      <div class="bl-parts">${PARTS.map(([k, label]) => partCard(k, label)).join("")}</div>
    </section>`;
    wire();
    wireRes();
    score();
  }

  // ------------------------------------------------------------ resources
  // Things the hero keeps a count of (mirrors, notes, stacks). Riders on any
  // part can count one; the rubric uses the average held.
  // Resources at a level, with every gain/lose effect folded in.
  const ctx = (level = 1) => ({ resources: R.resourcesAt(kit, level) });
  function resPanel() {
    const list = kit.resources || [];
    return `<details class="bl-res"${list.length ? " open" : ""}>
      <summary>Resources <span class="muted">· ${list.length ? list.map((r) => esc(r.name || "unnamed")).join(", ") : "mirrors, notes, stacks… that riders can count"}</span></summary>
      <p class="muted small">Add <b>Gain a resource</b> and <b>Lose or spend a resource</b> effects to the skills, passive or positional: each counts at how often its part fires (a passive that fires when hit, about ${R.K.hitsTaken} a turn). Use the two "other" boxes only for anything no effect covers. It starts full.</p>
      <ol class="bl-reslist">${list.map((r, i) => `<li data-res="${i}">
        <label>Name<input data-r="name" maxlength="30" value="${esc(r.name)}" placeholder="Mirror"></label>
        <label>Cap<input type="number" data-r="max" min="1" max="99" step="1" value="${esc(r.max)}"></label>
        <label>Other gain a turn<input type="number" data-r="gain" min="0" max="20" step="0.1" value="${esc(r.gain)}"></label>
        <label>Other loss a turn<input type="number" data-r="loss" min="0" max="20" step="0.1" value="${esc(r.loss)}"></label>
        <span class="bl-held" data-held="${i}"></span>
        <button type="button" class="link danger" data-resdel="${i}" aria-label="Remove resource" title="Remove">✕</button></li>`).join("")}</ol>
      <button type="button" class="tiny" id="blresadd">+ Add resource</button>
    </details>`;
  }
  function wireRes() {
    const box = root.querySelector("#blres");
    box.querySelector("#blresadd").onclick = () => {
      kit.resources = kit.resources || [];
      const id = "r" + (kit.resources.reduce((m, r) => Math.max(m, Number(String(r.id).slice(1)) || 0), 0) + 1);
      kit.resources.push({ id, name: "", max: 6, gain: 0, loss: 0 });
      redrawRes(true);
    };
    for (const li of box.querySelectorAll("[data-res]")) {
      const r = kit.resources[Number(li.dataset.res)];
      for (const inp of li.querySelectorAll("[data-r]")) {
        inp.addEventListener("input", () => {
          const f = inp.dataset.r;
          if (f === "name") r.name = inp.value;
          else if (inp.value !== "" && Number.isFinite(Number(inp.value))) r[f] = Number(inp.value);
          score();
        });
        // A new name shows up in every Counts list.
        if (inp.dataset.r === "name") inp.addEventListener("change", () => refreshCounts());
      }
      li.querySelector("[data-resdel]").onclick = async () => {
        const used = allEffects().filter((e) => e.count === "res:" + r.id).length;
        const moves = allEffects().filter((e) => e.res === r.id).length;
        const body = [used ? `${used} rider${used === 1 ? " counts" : "s count"} it; they go back to "Something else".` : "",
          moves ? `${moves} gain/lose effect${moves === 1 ? " is" : "s are"} left pointing at nothing (worth 0).` : ""].filter(Boolean).join(" ") || "Nothing uses it yet.";
        if (!(await V.confirmBox({ title: `Remove ${r.name || "this resource"}?`, body, ok: "Remove" }))) return;
        for (const e of allEffects()) { if (e.count === "res:" + r.id) e.count = "custom"; if (e.res === r.id) delete e.res; }
        kit.resources = kit.resources.filter((x) => x !== r);
        redrawRes(true);
        refreshCounts();
      };
    }
  }
  function redrawRes(open) {
    const box = root.querySelector("#blres");
    box.innerHTML = resPanel();
    if (open) box.querySelector("details").open = true;
    wireRes();
    score();
  }
  const allEffects = () => [...["s1", "s2", "s3"].flatMap((k) => kit.skills[k].effects || []), ...(kit.passive.effects || []), ...(kit.positional.effects || [])];
  // Redraw the cards whose riders list counts, so new resource names appear.
  function refreshCounts() {
    for (const [k] of PARTS) if ((partOf(k).effects || []).some((e) => R.ATTR[e.attr] && (R.ATTR[e.attr].counts || R.ATTR[e.attr].resource))) rerender(k);
  }

  function partCard(k, label) {
    const p = partOf(k);
    const on = fielded(k);
    const isSkill = k.startsWith("s");
    return `<article class="bl-part ${COLORS[k]}${on ? "" : " off"}" data-part="${k}">
      <header>
        ${iconTile(k, label)}
        <span class="bl-dot" aria-hidden="true"></span><b>${label}</b>
        ${k === "positional" ? `<span class="bl-name ro" title="A positional is named for its role">${esc(R.ROLES[p.role] ? R.ROLES[p.role].label : "Pick a role")}</span>`
          : `<input class="bl-name" data-f="name" placeholder="Name" maxlength="60" value="${esc(p.name)}" aria-label="${label} name">`}
        <span class="bl-pp" data-pp="${k}"></span>
      </header>
      ${on ? "" : `<p class="muted small">${kit.stars}★ heroes don't field ${label.toLowerCase()}: it isn't scored.</p>`}
      <div class="bl-opts">
        ${k === "s1" ? `<span class="muted small">No cooldown · levels 1–${R.RUNGS.s1 + 1}</span>` : ""}
        ${k === "s2" || k === "s3" ? `<label>Cooldown at level 1 <input type="number" data-f="cooldown" min="1" max="12" value="${esc(p.cooldown)}"></label>
          <span class="muted small" data-cdmax="${k}"></span>` : ""}
        ${!isSkill ? `<label>Fires <select data-f="trigger">${Object.entries(R.TRIGGERS).map(([t, d]) => `<option value="${t}"${(p.trigger || "always-on") === t ? " selected" : ""}>${esc(d.label)} · ×${n0(d.rate)}</option>`).join("")}</select></label>
          <span class="muted small">Doesn't level.</span>` : ""}
        ${k === "positional" ? `<label class="bl-pos${R.ROLES[p.role] ? "" : " need"}">Role <select data-f="role" required>
            ${R.ROLES[p.role] ? "" : `<option value="" selected>Pick one (required)</option>`}
            ${Object.entries(R.POSITIONS).map(([row, rl]) => `<optgroup label="${rl}">${Object.entries(R.ROLES).filter(([, r]) => r.position === row).map(([v, r]) => `<option value="${v}"${p.role === v ? " selected" : ""}>${r.label}${kit.homeRole === v ? " · this hero's class" : ""}</option>`).join("")}</optgroup>`).join("")}</select></label>
          <span class="muted small" data-posnote>${posNote(R.positionOf(p))}</span>` : ""}
      </div>
      <ol class="bl-effs">${(p.effects || []).map((e, i) => effRow(k, e, i)).join("")}</ol>
      <button type="button" class="tiny" data-add="${k}">+ Add effect</button>
      ${simpleBox(k, p)}
      ${flavorBox(k, p)}
      ${isSkill ? upgrades(k) : ""}
      ${isSkill ? clipBox(k) : ""}
      ${isSkill ? fxPanel(k) : ""}
    </article>`;
  }

  // ------------------------------------------------------------ flavor text
  // What players read for this part. Variables in braces are filled by the game
  // at the skill's level (Unity: Rules/Combat/SkillFlavor.cs): {1.mult} is effect
  // #1's mult, {2.chance} its chance, {1} the effect in words, {cooldown}, and a
  // resource's name {r1} and cap {r1.max}.
  const VAR = /\{([A-Za-z0-9_]+)(?:\.([A-Za-z]+))?\}/g;
  function flavorVars(k) {
    const p = partOf(k), out = [];
    (p.effects || []).forEach((e, j) => {
      const a = R.ATTR[e.attr];
      if (!a) return;
      for (const d of a.params) if (!(a.counts && d.k === "count")) out.push({ v: `{${j + 1}.${d.k}}`, tip: `#${j + 1} ${a.label}: ${d.label}` });
      if (a.chance) out.push({ v: `{${j + 1}.chance}`, tip: `#${j + 1} ${a.label}: chance %` });
      out.push({ v: `{${j + 1}}`, tip: `#${j + 1} in the game's own words` });
    });
    if (k.startsWith("s") && k !== "s1") out.push({ v: "{cooldown}", tip: "the cooldown at the level shown" });
    for (const r of kit.resources || []) out.push({ v: `{${r.id}}`, tip: `the resource's name (${r.name || "unnamed"})` }, { v: `{${r.id}.max}`, tip: `${r.name || "the resource"}'s cap` });
    return out;
  }
  // ------------------------------------------------------------ the simple line
  // What players read first, in the lists: a sentence or two of plain words, no
  // numbers. Empty, the game writes it from the effects (Unity: Rules/Combat/
  // KitSimple.cs); written here, this text replaces the game's. A named term in
  // [square brackets] is coloured in the game and its meaning listed on the
  // skill's sheet (Unity: Rules/Combat/Keywords.cs).
  function simpleBox(k, p) {
    return `<div class="bl-flv">
      <label for="blsmp-${k}">Simple line</label>
      <span class="muted small">The plain words players read first: a sentence or two, no numbers. Leave it empty and the game writes one from the effects. Put a named term in [square brackets] (e.g. [Flare]) to colour it and list its meaning.</span>
      <textarea id="blsmp-${k}" data-f="simple" rows="2" maxlength="240" placeholder="e.g. Hits one enemy three times and may [Flare] it each time.">${esc(p.simple || "")}</textarea>
      <div class="bl-flvout" data-smp="${k}"></div>
    </div>`;
  }
  function simplePreview(k) {
    const el = root && root.querySelector(`[data-smp="${k}"]`);
    if (!el) return;
    const p = partOf(k), t = String(p.simple || "").trim(), ST = window.SkillText;
    // The line the game writes from the effects as they stand (skilltext.js, generated from the Unity rules).
    let games = "";
    if (ST) {
      try {
        const at = k.startsWith("s") ? R.skillAt(p, k, 1, share()).skill : p;
        games = esc(ST.simpleRaw({ ...at, simple: "" }, kit)).replace(/\[([^\[\]]+)\]/g, (m, w) => (ST.find(w) ? `<b title="${esc(ST.find(w).text)}">${w}</b>` : w));
      } catch { games = ""; }
    }
    if (!t) { el.innerHTML = games ? `<p><span class="muted small">The game writes</span> ${games}</p>` : `<span class="muted small">Empty: the game writes this line from the effects.</span>`; return; }
    const words = t.split(/\s+/).length, notes = [];
    if (/\d/.test(t)) notes.push("has a number (numbers belong in the details)");
    if (words > 30) notes.push(words + " words (keep it under about 25)");
    for (const m of t.matchAll(/\[([^\[\]]+)\]/g)) if (ST && !ST.find(m[1])) notes.push(`[${m[1]}] is not a keyword the game knows`);
    el.innerHTML = `<p><span class="muted small">Players read</span> ${esc(t).replace(/\[([^\[\]]+)\]/g, "<b>$1</b>")}</p>`
      + (notes.length ? `<span class="bad">${esc(notes.join("; "))}</span>` : "")
      + (games ? `<p class="muted small">in place of the game's own: ${games}</p>` : "");
  }
  function flavorBox(k, p) {
    return `<div class="bl-flv">
      <label for="blflv-${k}">Flavor text</label>
      <span class="muted small">The details players read when they open the skill in the game, numbers and all. Write sentences, call the hero &quot;this hero&quot; or &quot;it&quot;, say &quot;turn meter&quot;, and leave what a keyword means to the Keywords list. Click a variable to put it in; the game fills it in at the skill's level.</span>
      <textarea id="blflv-${k}" data-f="flavor" rows="3" maxlength="600" placeholder="e.g. {1.mult}% DEF to one enemy.">${esc(p.flavor || "")}</textarea>
      <div class="bl-flvvars">${flavorVars(k).map((x) => `<button type="button" class="bl-var" data-var="${esc(x.v)}" title="${esc(x.tip)}">${esc(x.v)}</button>`).join("")}</div>
      <div class="bl-flvout" data-flv="${k}"></div>
    </div>`;
  }
  // The text with its variables filled from a part already at its level; unknown ones marked.
  function fillFlavor(text, part) {
    return esc(text).replace(VAR, (m, head, key) => {
      let v = null;
      if (head === "cooldown" && !key) v = part.cooldown !== undefined ? Math.max(0, Number(part.cooldown) || 0) : null;
      else if (/^\d+$/.test(head)) {
        const e = (part.effects || [])[Number(head) - 1], a = e && R.ATTR[e.attr];
        if (a && !key) v = R.scoreEffect(e, ctx(1)).text;
        else if (a && key === "chance") v = e.chance === undefined ? 100 : Number(e.chance);
        else if (a) { const d = a.params.find((x) => x.k === key); if (d) v = e.params && e.params[key] !== undefined && e.params[key] !== "" ? Number(e.params[key]) : d.def; }
      } else {
        const r = (kit.resources || []).find((x) => x.id === head);
        if (r && !key) v = r.name || r.id;
        else if (r && key === "max") v = r.max;
      }
      return v === null ? `<span class="bad" title="Names nothing in this kit">${m}</span>` : `<b>${esc(typeof v === "number" ? n0(v) : v)}</b>`;
    });
  }
  // What a details text says off the house style (the game's own lines never do): shown under the preview.
  const STYLE = [
    [/\b(he|she|her|hers|his|him|himself|herself)\b/i, "call the hero \"this hero\" or \"it\""],
    [/\bAP\b|action bar/, "say \"turn meter\""],
    [/\((every ally|every enemy|one enemy|the most hurt ally|the enemy front row|the enemy back row|[^)]*% chance)\)/, "say who it lands on in the sentence, not in brackets after it"],
    [/\([^)]{60,}\)/, "a long aside: make it a sentence, or leave it to the keyword"],
  ];
  const styleNotes = (t) => { const n = STYLE.filter(([re]) => re.test(t)).map(([, say]) => say); return n.length ? `<p class="small" style="color:#c0392b">Style: ${esc(n.join("; "))}.</p>` : ""; };
  function flavorPreview(k) {
    const el = root && root.querySelector(`[data-flv="${k}"]`);
    if (!el) return;
    const p = partOf(k), t = String(p.flavor || "").trim();
    if (!t) { el.innerHTML = `<span class="muted small">No flavor yet: the game lists the effects, one line each, as the details.</span>`; return; }
    if (!k.startsWith("s")) { el.innerHTML = `<p>${fillFlavor(t, p)}</p>` + styleNotes(t); return; }
    const max = R.skillAt(p, k, "max", share());
    el.innerHTML = `<p><span class="muted small">Lv 1</span> ${fillFlavor(t, R.skillAt(p, k, 1, share()).skill)}</p>
      <p><span class="muted small">Lv ${max.rungs.length + 1}</span> ${fillFlavor(t, max.skill)}</p>` + styleNotes(t);
  }

  // ------------------------------------------------------------ icons
  const iconAsset = (k) => { const a = hero ? V.assetsOf(hero)[`icon_${k}`] : null; return a && a.icon; };
  function iconTile(k, label) {
    const a = iconAsset(k);
    if (!hero) return `<span class="bl-icon none" title="Pick a hero to upload icons">Icon</span>`;
    if (isBoss(hero)) return `<span class="bl-icon none" title="Boss stages have no skill icons yet">Icon</span>`;
    if (k === "positional" && !a) {
      const d = V.positionalIcon(hero, kit.positional.role);
      if (d) return `<span class="bl-iconwrap"><button type="button" class="bl-icon dflt" data-icon="${k}" title="The ${esc(R.ROLES[kit.positional.role].label)} icon, used by every hero of this role. Click to upload ${esc(charOf(hero).name)}'s own instead." aria-label="Upload ${esc(charOf(hero).name)}'s own positional icon">
          ${d.url ? `<img alt="" src="${esc(d.url)}">` : `<img alt="" data-iconimg="${esc(d.asset.id)}">`}<i class="bl-dfltbadge">Role</i></button></span>`;
    }
    return `<span class="bl-iconwrap"><button type="button" class="bl-icon${a ? "" : " none"}" data-icon="${k}" title="${a ? "Replace" : "Upload"} the ${label} icon" aria-label="${a ? "Replace" : "Upload"} the ${label} icon">
        ${a ? `<img alt="" data-iconimg="${esc(a.id)}">` : "+ Icon"}</button>
      ${a ? `<button type="button" class="bl-icondel" data-icondel="${k}" title="Remove the ${label} icon" aria-label="Remove the ${label} icon">✕</button>` : ""}</span>`;
  }
  function hydrateIcons(el) {
    for (const img of el.querySelectorAll("[data-iconimg]")) {
      const a = V.state().assets.find((x) => x.id === img.dataset.iconimg);
      if (a) V.fileURL(a).then((u) => { img.src = u; }).catch(() => {});
    }
  }
  async function uploadIcon(k) {
    const label = PARTS.find((x) => x[0] === k)[1];
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const f = input.files[0];
      if (!f) return;
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return V.toast("Icons must be PNG, JPEG or WebP", true);
      if (f.size > 5 * 1024 * 1024) return V.toast("Icons must be under 5 MB", true);
      const old = iconAsset(k);
      if (old) {
        const url = await V.fileURL(old).catch(() => "");
        const ok = await V.confirmBox({ title: `Replace the ${label} icon?`, body: "The new image takes its place in Drive.",
          media: url ? `<img class="bl-cficon" alt="" src="${esc(url)}">` : "", ok: "Replace", danger: false });
        if (!ok) return;
      }
      const fd = new FormData();
      fd.append("image", f, f.name); fd.append("name", charOf(hero).name);
      const tile = root && root.querySelector(`[data-icon="${k}"]`);
      if (tile) tile.classList.add("busy");
      try {
        await V.api(`/api/assets/${encodeURIComponent(hero)}/icon_${k}`, { method: "POST", body: fd });
        await V.load(true);
        V.toast(`${label} icon saved`);
      } catch (e) { V.toast(e.message, true); }
      redrawIcon(k);
    };
    input.click();
  }
  async function removeIcon(k) {
    const label = PARTS.find((x) => x[0] === k)[1];
    const a = iconAsset(k);
    const url = a ? await V.fileURL(a).catch(() => "") : "";
    const ok = await V.confirmBox({ title: `Remove the ${label} icon?`, body: "The image goes to the Drive trash. You can restore it from there for 30 days.",
      media: url ? `<img class="bl-cficon" alt="" src="${esc(url)}">` : "", ok: "Remove" });
    if (!ok) return;
    try {
      await V.api(`/api/assets/${encodeURIComponent(hero)}/icon_${k}?name=${encodeURIComponent(charOf(hero).name)}`, { method: "DELETE" });
      await V.load(true);
      V.toast("Removed");
    } catch (e) { V.toast(e.message, true); }
    redrawIcon(k);
  }
  function redrawIcon(k) {
    if (!root) return;
    const head = root.querySelector(`.bl-part[data-part="${k}"] header`);
    const old = head && (head.querySelector(".bl-iconwrap") || head.querySelector(".bl-icon"));
    if (!old) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = iconTile(k, PARTS.find((x) => x[0] === k)[1]);
    const fresh = tmp.firstElementChild;
    old.replaceWith(fresh);
    wireIcon(fresh);
    hydrateIcons(fresh);
  }
  function wireIcon(el) {
    for (const b of el.querySelectorAll ? [el, ...el.querySelectorAll("*")] : []) {
      if (b.dataset && b.dataset.icon) b.onclick = () => uploadIcon(b.dataset.icon);
      if (b.dataset && b.dataset.icondel) b.onclick = () => removeIcon(b.dataset.icondel);
    }
  }

  // ------------------------------------------------------------ upgrades
  // Standard: the rubric's ladder, shown read-only. Custom: the skill carries
  // its own `levels` (one list of changes per level), edited here.
  const share = () => R.rungShare(kit.stars);
  const effName = (skill, j) => { const e = skill.effects[j]; const a = e && R.ATTR[e.attr]; return a ? `#${j + 1} ${a.label.replace(/ \(.*\)$/, "")}` : `#${j + 1}`; };
  function changeText(c, skill) {
    if (c.cooldown) return `cooldown ${c.cooldown > 0 ? "+" : "−"}${Math.abs(c.cooldown)}`;
    if (c.chance) return `+${n0(c.chance)}% chance · ${effName(skill, c.e)}`;
    if (c.k) {
      const e = skill.effects[c.e], a = e && R.ATTR[e.attr], d = a && a.params.find((x) => x.k === c.k);
      return `${c.add >= 0 ? "+" : ""}${n0(c.add)} ${d ? d.label : c.k} · ${effName(skill, c.e)}`;
    }
    return "?";
  }
  function upgrades(k) {
    const sk = kit.skills[k];
    const custom = Array.isArray(sk.levels);
    const rungs = custom ? sk.levels : R.autoLadder(sk, k, share());
    const rows = rungs.map((r, i) => {
      const lv = i + 2;
      const unlock = (sk.effects || []).map((e, j) => (Number(e.from) === lv ? `<span class="bl-chg unlock">unlocks ${esc(effName(sk, j))}</span>` : "")).join("");
      const changes = custom
        ? r.map((c, ci) => changeEditor(k, sk, i, ci, c)).join("")
        : r.map((c) => `<span class="bl-chg">${esc(changeText(c, sk))}</span>`).join("");
      return `<li class="bl-lv" data-rung="${i}"><b>Lv ${lv}</b><span class="num bl-lvpp" data-lvpp="${k}:${lv}"></span>
        <div class="bl-chgs">${changes}${unlock}${!r.length && !unlock ? `<span class="muted small">no change</span>` : ""}
          ${custom ? `<button type="button" class="link" data-addchg="${i}">+ change</button>` : ""}</div></li>`;
    }).join("");
    return `<details class="bl-up" data-up="${k}"${openUp.has(k) ? " open" : ""}>
      <summary>Upgrades · <b>${custom ? "custom" : "standard"}</b> · levels 1–${rungs.length + 1} <span class="muted" data-upsum="${k}"></span></summary>
      <div class="bl-upbar">
        ${custom ? `<button type="button" class="tiny" data-upstd="${k}">Back to standard</button>
          <button type="button" class="tiny" data-uplv="add">+ Level</button><button type="button" class="tiny" data-uplv="del"${rungs.length ? "" : " disabled"}>− Last level</button>`
        : `<button type="button" class="tiny" data-upcustom="${k}">Customize</button>
          <span class="muted small">Each level grows every number by ${n0(share() * 100)}% of its level-1 value${k === "s1" ? "" : "; the last two take a turn off the cooldown"}. Chances climb to 100%.</span>`}
      </div>
      <ol class="bl-lvs"><li class="bl-lv"><b>Lv 1</b><span class="num bl-lvpp" data-lvpp="${k}:1"></span><div class="bl-chgs"><span class="muted small">as built above</span></div></li>${rows}</ol>
    </details>`;
  }
  function changeEditor(k, sk, i, ci, c) {
    const type = c.cooldown ? "cooldown" : c.chance !== undefined ? "chance" : "grow";
    const effSel = `<select data-cf="e" aria-label="Effect">${(sk.effects || []).map((e, j) => `<option value="${j}"${j === c.e ? " selected" : ""}>${esc(effName(sk, j))}</option>`).join("")}</select>`;
    const e = sk.effects[c.e], a = e && R.ATTR[e.attr];
    const paramSel = a ? `<select data-cf="k" aria-label="Number">${a.params.map((d) => `<option value="${d.k}"${d.k === c.k ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</select>` : "";
    return `<span class="bl-chg edit" data-chg="${i}:${ci}">
      <select data-cf="type" aria-label="Change">${[["grow", "Grow a number"], ["chance", "Raise the chance"], ["cooldown", "Cooldown −1"]].map(([v, l]) => `<option value="${v}"${v === type ? " selected" : ""}>${l}</option>`).join("")}</select>
      ${type === "grow" ? `${effSel}${paramSel}<input type="number" data-cf="add" step="any" value="${esc(c.add)}" aria-label="Amount">` : ""}
      ${type === "chance" ? `${effSel}<input type="number" data-cf="chance" step="any" value="${esc(c.chance)}" aria-label="Chance points">` : ""}
      <button type="button" class="link danger" data-delchg title="Remove this change" aria-label="Remove this change">✕</button></span>`;
  }
  function wireUpgrades(card, k) {
    const sk = kit.skills[k];
    const det = card.querySelector(".bl-up");
    if (!det) return;
    det.addEventListener("toggle", () => { if (det.open) openUp.add(k); else openUp.delete(k); });
    const $ = (s) => card.querySelector(s);
    if ($(`[data-upcustom]`)) $(`[data-upcustom]`).onclick = () => { sk.levels = R.autoLadder(sk, k, share()); openUp.add(k); rerender(k); };
    if ($(`[data-upstd]`)) $(`[data-upstd]`).onclick = async () => {
      if (!(await V.confirmBox({ title: "Go back to the standard upgrades?", body: "Your custom levels for this skill are dropped. Nothing is saved until you press Save.", ok: "Use standard", danger: true }))) return;
      delete sk.levels; rerender(k);
    };
    for (const b of card.querySelectorAll("[data-uplv]")) b.onclick = () => {
      if (b.dataset.uplv === "add") sk.levels.push([]); else sk.levels.pop();
      rerender(k);
    };
    for (const b of card.querySelectorAll("[data-addchg]")) b.onclick = () => {
      const has = (sk.effects || []).length;
      sk.levels[Number(b.dataset.addchg)].push(has ? { e: 0, k: R.ATTR[sk.effects[0].attr].params[0] ? R.ATTR[sk.effects[0].attr].params[0].k : "mult", add: 0 } : { cooldown: -1 });
      rerender(k);
    };
    for (const el of card.querySelectorAll("[data-chg]")) {
      const [i, ci] = el.dataset.chg.split(":").map(Number);
      const c = sk.levels[i][ci];
      el.querySelector("[data-delchg]").onclick = () => { sk.levels[i].splice(ci, 1); rerender(k); };
      el.querySelector('[data-cf="type"]').onchange = (ev) => {
        const t = ev.target.value, e0 = sk.effects[c.e || 0], a0 = e0 && R.ATTR[e0.attr];
        sk.levels[i][ci] = t === "cooldown" ? { cooldown: -1 } : t === "chance" ? { e: c.e || 0, chance: 10 } : { e: c.e || 0, k: a0 && a0.params[0] ? a0.params[0].k : "mult", add: 0 };
        rerender(k);
      };
      const eSel = el.querySelector('[data-cf="e"]');
      if (eSel) eSel.onchange = () => { c.e = Number(eSel.value); if (c.k !== undefined) { const a = R.ATTR[sk.effects[c.e].attr]; c.k = a.params[0] ? a.params[0].k : c.k; } rerender(k); };
      const kSel = el.querySelector('[data-cf="k"]');
      if (kSel) kSel.onchange = () => { c.k = kSel.value; score(); };
      for (const f of ["add", "chance"]) {
        const inp = el.querySelector(`[data-cf="${f}"]`);
        if (inp) inp.addEventListener("input", () => { if (inp.value !== "" && Number.isFinite(Number(inp.value))) { c[f] = Number(inp.value); score(); } });
      }
    }
  }

  function attrOptions(sel) {
    return Object.entries(R.CATEGORIES).map(([cat, label]) => {
      const list = R.ATTRIBUTES.filter((a) => a.cat === cat);
      return list.length ? `<optgroup label="${esc(label)}">${list.map((a) => `<option value="${a.id}"${a.id === sel ? " selected" : ""}>${esc(a.label)}</option>`).join("")}</optgroup>` : "";
    }).join("");
  }
  // The role names the positional and sets where it works.
  function setRole(p, role) {
    const r = R.ROLES[role];
    if (!r) { delete p.role; delete p.position; p.name = ""; return; }
    p.role = role; p.position = r.position; p.name = r.label;
  }
  function posNote(pos) {
    if (!R.POSITIONS[pos]) return "Not scored until a role is picked.";
    return kit.home && kit.home !== pos ? `Off this hero's row: counted at ${Math.round(R.K.offRow * 100)}%.` : `Works ${Math.round(R.K.occupancy * 100)}% of the time.`;
  }

  // "When": how often the effect is on; passives and positionals also get
  // events, which make the effect fire on its own at that event's rate.
  function whenOptions(k, sel) {
    const opt = ([t, d]) => `<option value="${t}"${t === sel ? " selected" : ""}>${esc(d.label)}</option>`;
    const all = Object.entries(R.CONDITIONS);
    const states = all.filter(([, d]) => !d.event), events = all.filter(([, d]) => d.event);
    if (k.startsWith("s")) return states.map(opt).join("") + (events.some(([t]) => t === sel) ? `<option value="${esc(sel)}" selected>${esc(R.CONDITIONS[sel].label)} (passives only)</option>` : "");
    return `<optgroup label="While (how much of the time)">${states.map(opt).join("")}</optgroup>
      <optgroup label="On its own, each time…">${events.map(([t, d]) => opt([t, { label: `${d.label} · ×${n0(R.TRIGGERS[d.event].rate)}` }])).join("")}</optgroup>`;
  }

  // The count a rider works out for itself (extra targets, a resource), or null.
  function autoCount(e) {
    if (String(e.count || "").startsWith("res:")) {
      const r = R.resourcesAt(kit, 1).find((x) => "res:" + x.id === e.count);
      return r ? () => Math.round(R.resHeld(r) * 10) / 10 : null;
    }
    return R.COUNTS[e.count] && R.COUNTS[e.count].auto ? (x) => R.COUNTS[e.count].auto(x) : null;
  }
  function effRow(k, e, i) {
    const a = R.ATTR[e.attr] || R.ATTR.damage;
    const val = (d) => (e.params && e.params[d.k] !== undefined ? e.params[d.k] : d.def);
    return `<li class="bl-eff" data-i="${i}">
      <div class="bl-row">
        <select data-e="attr" aria-label="Effect">${attrOptions(a.id)}</select>
        <button type="button" class="link danger" data-del="${i}" aria-label="Remove effect" title="Remove">✕</button>
      </div>
      ${a.resource ? `<label class="bl-counts">Resource<select data-e="res">${(kit.resources || []).length
        ? `${e.res ? "" : `<option value="" selected>Pick one</option>`}${kit.resources.map((r) => `<option value="${esc(r.id)}"${e.res === r.id ? " selected" : ""}>${esc(r.name || "Unnamed resource")}</option>`).join("")}`
        : `<option value="">Add one in Resources first</option>`}</select></label>` : ""}
      ${a.counts ? `<label class="bl-counts">Adds<select data-e="scale">${Object.entries(R.SCALES).map(([c, d]) => `<option value="${c}"${c === (e.scale || "atk") ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</select></label>` : ""}
      ${a.counts ? `<label class="bl-counts">Counts<select data-e="count">
        ${(kit.resources || []).length ? `<optgroup label="This hero's resources">${kit.resources.map((r) => `<option value="res:${esc(r.id)}"${e.count === "res:" + r.id ? " selected" : ""}>${esc(r.name || "Unnamed resource")} held</option>`).join("")}</optgroup>` : ""}
        <optgroup label="On the board">${Object.entries(R.COUNTS).map(([c, d]) => `<option value="${c}"${c === (e.count || "custom") ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</optgroup></select></label>` : ""}
      <div class="bl-params">
        ${a.params.map((d) => {
          const auto = a.counts && d.k === "count" && autoCount(e);
          return `<label>${esc(d.label)}<input type="number" data-p="${d.k}" min="${d.min}" max="${d.max}" step="${d.step || 1}" value="${esc(auto ? auto(e) : val(d))}"${auto ? ` disabled title="${String(e.count).startsWith("res:") ? "The average held, from the resource" : "Worked out from Affects"}"` : ""}></label>`;
        }).join("")}
        <label>Affects<select data-e="target">${Object.entries(R.TARGETS).map(([t, d]) => `<option value="${t}"${t === e.target ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</select></label>
        <label>When<select data-e="condition">${whenOptions(k, e.condition || "always")}</select></label>
        ${a.chance ? `<label>Chance %<input type="number" data-e="chance" min="1" max="100" value="${esc(e.chance === undefined ? 50 : e.chance)}"></label>` : ""}
        ${k.startsWith("s") ? `<label>Unlocks at<select data-e="from">${Array.from({ length: R.RUNGS[k] + 1 }, (_, n) => n + 1).map((n) => `<option value="${n}"${n === (Number(e.from) || 1) ? " selected" : ""}>${n === 1 ? "level 1 (start)" : "level " + n}</option>`).join("")}</select></label>` : ""}
      </div>
      <div class="bl-out" data-out="${k}:${i}"></div>
    </li>`;
  }

  // ------------------------------------------------------------ score (live)
  function line(s, label, partsPow) {
    const scale = Math.max(s.hi * 1.35, s.power * 1.08, 10);
    const at = (v) => `${Math.max(0, Math.min(100, (v / scale) * 100))}%`;
    const step = scale > 300 ? 50 : scale > 120 ? 25 : 10;
    const ticks = [];
    for (let v = 0; v <= scale; v += step) ticks.push(v);
    let x = 0;
    const segs = PARTS.map(([k]) => {
      const w = Math.max(0, partsPow[k] || 0);
      const seg = `<span class="bl-seg ${COLORS[k]}" style="left:${at(x)};width:calc(${at(x + w)} - ${at(x)})" title="${esc(k)}: ${n0(partsPow[k] || 0)}"></span>`;
      x += w;
      return seg;
    }).join("");
    const tone = s.verdict === "in band" ? "ok" : s.verdict;
    return `<div class="bl-line">
      <div class="bl-head"><b>${label}</b><span class="sk-chip ${tone}">${s.verdict === "in band" ? "in band" : s.verdict === "over" ? `${n0(s.power - s.hi)} over` : `${n0(s.lo - s.power)} short`}</span>
        <span class="bl-big"><b class="num">${n0(s.power)}</b> <span class="muted">goal ${Math.round(s.target)} (${Math.round(s.lo)}–${Math.round(s.hi)})</span></span></div>
      <div class="bl-track" role="img" aria-label="${label}: Power ${n0(s.power)}, goal ${Math.round(s.target)}">
        <span class="bl-band" style="left:${at(s.lo)};width:calc(${at(s.hi)} - ${at(s.lo)})"></span>
        ${segs}
        <span class="bl-goal" style="left:${at(s.target)}"><i>${Math.round(s.target)}</i></span>
        <span class="bl-now ${tone}" style="left:${at(s.power)}"></span>
      </div>
      <div class="bl-ticks">${ticks.map((v) => `<span style="left:${at(v)}">${v}</span>`).join("")}</div>
    </div>`;
  }
  const powOf = (s) => ({ ...Object.fromEntries(Object.entries(s.parts.skills).map(([k, p]) => [k, p.power])), passive: s.parts.passive.power, positional: s.parts.positional.power });

  function score() {
    if (!root) return;
    const s = R.scoreKit(kit), x = s.max;
    const a = powOf(s), b = powOf(x);
    root.querySelector("#blscore").innerHTML = `
      ${line(s, "Level 1", a)}
      ${line(x, "Max level", b)}
      <div class="bl-legend">${PARTS.filter(([k]) => fielded(k)).map(([k, l]) => `<span><i class="bl-dot ${COLORS[k]}"></i>${l} <b class="num">${n0(a[k] || 0)}</b><span class="muted"> → ${n0(b[k] || 0)}</span></span>`).join("")}</div>
      ${s.warnings.length ? `<ul class="sk-warn">${s.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}`;
    for (const [k] of PARTS) {
      const el = root.querySelector(`[data-pp="${k}"]`);
      if (el) el.innerHTML = fielded(k) ? `<b class="num">${n0(a[k] || 0)}</b><span class="muted"> → ${n0(b[k] || 0)}</span>` : "";
      const cd = root.querySelector(`[data-cdmax="${k}"]`);
      if (cd && s.parts.skills[k]) cd.textContent = `→ ${x.parts.skills[k].cooldown} at level ${R.RUNGS[k] + 1} · used ${Math.round(s.parts.skills[k].share * 100)}% → ${Math.round(x.parts.skills[k].share * 100)}% of turns`;
      const p = partOf(k);
      const lo = k.startsWith("s") ? s.kit.skills[k] : p, hi = k.startsWith("s") ? x.kit.skills[k] : p;
      (p.effects || []).forEach((e, i) => {
        const out = root.querySelector(`[data-out="${k}:${i}"]`);
        if (!out) return;
        const e1 = R.scoreEffect(lo.effects[i], ctx(1)), e2 = R.scoreEffect(hi.effects[i], ctx("max"));
        out.innerHTML = `<span class="num">${n0(e1.pp)} PP</span>${k.startsWith("s") ? `<span class="muted"> → </span><span class="num">${n0(e2.pp)}</span>` : ""} <span class="muted">· ${esc(e1.text)}${k.startsWith("s") && e2.text !== e1.text ? ` <span class="sk-up">→ ${esc(e2.text)}</span>` : ""}</span>`;
      });
    }
    for (const k of ["s1", "s2", "s3"]) {
      const sk = kit.skills[k];
      for (const el of root.querySelectorAll(`[data-lvpp^="${k}:"]`)) {
        const lv = Number(el.dataset.lvpp.split(":")[1]);
        el.textContent = `${n0(R.scoreSkill(R.skillAt(sk, k, lv, share()).skill, ctx(lv)).pp)} PP`;
      }
      const sum = root.querySelector(`[data-upsum="${k}"]`);
      if (sum) sum.textContent = `· ${n0(R.scoreSkill(R.skillAt(sk, k, 1, share()).skill, ctx(1)).pp)} → ${n0(R.scoreSkill(R.skillAt(sk, k, "max", share()).skill, ctx("max")).pp)} PP per use`;
    }
    const rs = root.querySelector(".bl-res summary .muted");
    if (rs && (kit.resources || []).length) rs.textContent = "· " + kit.resources.map((r) => r.name || "unnamed").join(", ");
    const r1 = R.resourcesAt(kit, 1), rx = R.resourcesAt(kit, "max");
    r1.forEach((r, i) => {
      const el = root.querySelector(`[data-held="${i}"]`);
      if (!el) return;
      const m = rx[i], fe = r.fromEffects;
      el.innerHTML = `≈ <b class="num">${n0(R.resHeld(r))}</b>${Math.abs(R.resHeld(m) - R.resHeld(r)) >= 0.05 ? ` → <b class="num">${n0(R.resHeld(m))}</b>` : ""} held
        <span class="muted">· +${n0(r.gain)} / −${n0(r.loss)} a turn${fe.gain || fe.loss ? ` (effects +${n0(fe.gain)} / −${n0(fe.loss)})` : ""}</span>`;
    });
    for (const card of root.querySelectorAll(".bl-part")) {
      const p = partOf(card.dataset.part);
      (p.effects || []).forEach((e, i) => {
        const f = R.ATTR[e.attr] && R.ATTR[e.attr].counts && autoCount(e);
        const inp = f && card.querySelector(`.bl-eff[data-i="${i}"] [data-p="count"]`);
        if (inp) inp.value = f(e);
      });
    }
    for (const [k] of PARTS) { flavorPreview(k); simplePreview(k); }
    const st = root.querySelector("#blsave");
    if (st) st.textContent = dirty() || !loadedAt ? "Save kit" : "Saved";
    if (st) st.disabled = !hero || busy;
  }

  // ------------------------------------------------------------ wiring
  function wire() {
    const $ = (s) => root.querySelector(s);
    $("#blh").onchange = async (e) => {
      const to = e.target.value;
      if (dirty() && !(await V.confirmBox({ title: "Leave without saving?", body: "This kit has unsaved changes.", ok: "Leave", danger: true }))) { e.target.value = hero; return; }
      history.replaceState(null, "", to ? `#/skills/builder/${to}` : "#/skills/builder");
      open(to);
    };
    $("#bls").onchange = (e) => { kit.stars = Number(e.target.value); render(); };
    $("#blstart").onclick = async () => {
      if (!(await V.confirmBox({ title: "Start this kit over?", body: "Every skill, the passive and the positional go back to blank. Nothing is saved until you press Save.", ok: "Start over", danger: true }))) return;
      kit = blank(kit.stars); render();
    };
    $("#blsave").onclick = save;
    for (const card of root.querySelectorAll(".bl-part")) wireCard(card);
  }
  function wireCard(card) {
    wireIcon(card);
    hydrateIcons(card);
    if (card.dataset.part.startsWith("s")) { wireUpgrades(card, card.dataset.part); wireFx(card, card.dataset.part); }
    {
      const k = card.dataset.part, p = partOf(k);
      for (const el of card.querySelectorAll("[data-f]")) {
        el.addEventListener("input", () => {
          const f = el.dataset.f;
          if (f === "role") return; // handled on change: it sets the name and position too
          p[f] = f === "cooldown" ? Math.max(1, Number(el.value) || 1) : el.value;
          if ((f === "flavor" || f === "simple") && !el.value.trim()) delete p[f];
          if (f === "simple") simplePreview(k);
          score();
        });
        if (el.tagName === "SELECT") el.onchange = () => {
          if (el.dataset.f === "role") { setRole(p, el.value); rerender(k); return; }
          p[el.dataset.f] = el.value; score();
        };
      }
      // A variable chip goes in at the cursor.
      for (const b of card.querySelectorAll("[data-var]")) b.onclick = () => {
        const ta = card.querySelector('textarea[data-f="flavor"]');
        const at = ta.selectionStart ?? ta.value.length, end = ta.selectionEnd ?? at;
        ta.value = ta.value.slice(0, at) + b.dataset.var + ta.value.slice(end);
        ta.focus(); ta.selectionStart = ta.selectionEnd = at + b.dataset.var.length;
        ta.dispatchEvent(new Event("input"));
      };
      card.querySelector("[data-add]").onclick = () => {
        p.effects = p.effects || [];
        p.effects.push(k.startsWith("s") ? { attr: "damage", params: { mult: 100 }, target: "enemy" } : { attr: "statAtk", params: { amt: 10 }, target: "self" });
        rerender(k);
      };
      for (const li of card.querySelectorAll(".bl-eff")) {
        const e = p.effects[Number(li.dataset.i)];
        li.querySelector("[data-del]").onclick = () => {
          const j = Number(li.dataset.i);
          p.effects.splice(j, 1);
          if (Array.isArray(p.levels)) p.levels = p.levels.map((r) => r.filter((c) => c.e === undefined || c.e !== j).map((c) => (c.e > j ? { ...c, e: c.e - 1 } : c)));
          rerender(k);
        };
        const rSel = li.querySelector('[data-e="res"]');
        if (rSel) rSel.onchange = () => { if (rSel.value) e.res = rSel.value; else delete e.res; score(); };
        const scSel = li.querySelector('[data-e="scale"]');
        if (scSel) scSel.onchange = () => {
          e.scale = scSel.value;
          e.params = e.params || {}; e.params.add = R.SCALES[e.scale].def;
          // Healing and shields go on allies, damage on enemies.
          const ally = R.SCALES[e.scale].heal, side = (R.TARGETS[e.target] || {}).side;
          if (ally && side !== "ally") e.target = "ally"; else if (!ally && side === "ally") e.target = "enemy";
          rerender(k, Number(li.dataset.i));
        };
        const cSel = li.querySelector('[data-e="count"]');
        if (cSel) cSel.onchange = () => {
          const c = R.COUNTS[cSel.value];
          e.count = cSel.value;
          if (c && !c.auto) { e.params = e.params || {}; e.params.count = c.typical; }
          rerender(k, Number(li.dataset.i));
        };
        const fromSel = li.querySelector('[data-e="from"]');
        if (fromSel) fromSel.onchange = () => { const v = Number(fromSel.value); if (v > 1) e.from = v; else delete e.from; rerender(k); };
        li.querySelector('[data-e="attr"]').onchange = (ev) => {
          const a = R.ATTR[ev.target.value];
          e.attr = a.id; e.params = Object.fromEntries(a.params.map((d) => [d.k, d.def]));
          e.target = ["damage", "rider", "debuff", "control"].includes(a.cat) || ["oilslicked", "mark", "reposition"].includes(a.id) ? "enemy" : a.cat === "stat" ? "self" : "ally";
          if (a.chance) e.chance = 50; else delete e.chance;
          if (a.counts) { e.count = "extra-targets"; e.scale = "atk"; } else { delete e.count; delete e.scale; }
          if (a.resource) { e.target = "self"; if ((kit.resources || [])[0] && !e.res) e.res = kit.resources[0].id; } else delete e.res;
          // Custom levels that grew a number this attribute doesn't have now grow its first one.
          const j = Number(li.dataset.i);
          if (Array.isArray(p.levels)) for (const r of p.levels) for (const c of r) {
            if (c.e !== j) continue;
            if (c.k !== undefined && !a.params.some((d) => d.k === c.k)) c.k = a.params[0] ? a.params[0].k : c.k;
            if (c.chance !== undefined && !a.chance) { delete c.chance; c.k = a.params[0] ? a.params[0].k : "mult"; c.add = 0; }
          }
          rerender(k, j);
        };
        for (const sel of li.querySelectorAll('select[data-e="target"], select[data-e="condition"]')) sel.onchange = () => {
          e[sel.dataset.e] = sel.value;
          const auto = R.ATTR[e.attr].counts && autoCount(e);
          const inp = li.querySelector('[data-p="count"]');
          if (auto && inp) inp.value = auto(e);
          score();
        };
        const ch = li.querySelector('[data-e="chance"]');
        if (ch) ch.addEventListener("input", () => { e.chance = Math.max(1, Math.min(100, Number(ch.value) || 50)); score(); });
        for (const inp of li.querySelectorAll("[data-p]")) inp.addEventListener("input", () => {
          if (inp.value === "" || !Number.isFinite(Number(inp.value))) return;
          e.params = e.params || {}; e.params[inp.dataset.p] = Number(inp.value); score();
        });
      }
    }
  }
  // Redraw one part card (structure changed), keeping the rest of the page.
  function rerender(k, focusEff) {
    const card = root.querySelector(`.bl-part[data-part="${k}"]`);
    const label = PARTS.find((x) => x[0] === k)[1];
    const tmp = document.createElement("div");
    tmp.innerHTML = partCard(k, label);
    const fresh = tmp.firstElementChild;
    card.replaceWith(fresh);
    wireCard(fresh);
    score();
    if (focusEff !== undefined) { const el = root.querySelector(`.bl-part[data-part="${k}"] .bl-eff[data-i="${focusEff}"] select`); if (el) el.focus(); }
  }

  // A boss stage's kit goes to its boss's row (the Bosses tab).
  async function saveBoss() {
    const c = charOf(hero);
    busy = true; score();
    try {
      const r = await V.api(`/api/bosses/${encodeURIComponent(c.boss)}/kit/${c.stage}`, { method: "PUT", json: { kit } });
      const st = V.state();
      if (st) st.bosses = (st.bosses || []).map((b) => (b.id === r.boss.id ? r.boss : b));
      kits = kits.filter((k) => !isBoss(k.char)).concat(bossKits());
      loadedAt = stampOf(kits.find((k) => k.char === hero));
      saved = JSON.stringify(kit);
      V.toast(`Saved the kit of ${c.name}`);
      busy = false; render();
    } catch (e) { busy = false; score(); V.toast(e.message, true); }
  }

  async function save() {
    if (!hero || busy) return;
    if (isBoss(hero)) return saveBoss();
    // Saving over a kit someone else saved (or one saved since this was opened) asks first.
    let latest = null;
    try { latest = ((await V.api("/api/kits")).kits || []).find((k) => k.char === hero); } catch { /* checked server-side anyway */ }
    const me = V.session().email;
    if (latest && (latest.updatedBy !== me || stampOf(latest) !== loadedAt)) {
      const who = latest.updatedBy === me ? "you" : String(latest.updatedBy).split("@")[0];
      const since = stampOf(latest) !== loadedAt && loadedAt !== "";
      const ok = await V.confirmBox({ title: `Replace the saved kit for ${charOf(hero).name}?`,
        body: `It was last saved by ${who}, ${new Date(latest.updated).toLocaleString()}${since ? ", after you opened it here" : ""}. Saving replaces it with this one.`,
        ok: "Replace", danger: true });
      if (!ok) return;
    }
    busy = true; score();
    const s = R.scoreKit(kit);
    try {
      const r = await V.api(`/api/kits/${encodeURIComponent(hero)}`, { method: "PUT", json: { kit, power: s.power, powerMax: s.max.power, rubric: R.VERSION } });
      kits = kits.filter((k) => k.char !== hero).concat([r.kit]);
      loadedAt = stampOf(r.kit);
      const st = V.state();
      if (st) st.kits = (st.kits || []).filter((k) => k.char !== hero).concat([r.kit]);
      saved = JSON.stringify(kit);
      V.toast(`Saved ${charOf(hero).name}'s kit`);
      busy = false; render();
    } catch (e) { busy = false; score(); V.toast(e.message, true); }
  }

  window.Builder = { mount, unmount, dirty };
})();
