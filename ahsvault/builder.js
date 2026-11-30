// AH Vault kit builder: edit a hero's three skills, passive and positional,
// and watch two number lines (Power at level 1 and at max level) against the
// targets for its star level. Kits are saved to the Sheet's Kits tab.
(function () {
  "use strict";
  let V, R, root = null, kits = null, hero = "", kit = null, saved = "", busy = false;
  const PARTS = [["s1", "Skill 1"], ["s2", "Skill 2"], ["s3", "Skill 3"], ["passive", "Passive"], ["positional", "Positional"]];
  const COLORS = { s1: "c1", s2: "c2", s3: "c3", passive: "c4", positional: "c5" };

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const n0 = (x) => (Math.round(x * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const chars = () => ((V.state() && V.state().characters) || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const charOf = (id) => chars().find((c) => c.id === id);
  const dirty = () => kit && JSON.stringify(kit) !== saved;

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
    try { if (!kits) kits = (await V.api("/api/kits")).kits; }
    catch (e) { if (root) root.innerHTML = `<div class="panel">Couldn't load saved kits: ${esc(e.message)}</div>`; return; }
    if (!root) return;
    open(opts.hero || hero || "");
  }
  function unmount() { root = null; }

  function open(id) {
    hero = id && charOf(id) ? id : "";
    const c = charOf(hero);
    const have = hero && kits.find((k) => k.char === hero && k.kit);
    kit = have ? clone(have.kit) : blank(c ? c.stars : 3);
    for (const k of ["s1", "s2", "s3"]) kit.skills[k] = kit.skills[k] || blank(kit.stars).skills[k];
    kit.passive = kit.passive || blank().passive;
    kit.positional = kit.positional || blank().positional;
    saved = JSON.stringify(kit);
    render();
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
          <select id="blh"><option value="">Scratch kit (not saved)</option>${chars().map((x) => `<option value="${esc(x.id)}"${x.id === hero ? " selected" : ""}>${esc(x.name)} · ${x.stars}★${kits.some((k) => k.char === x.id) ? " · built" : ""}</option>`).join("")}</select></div>
        <div><label for="bls">Stars</label>
          <select id="bls">${[1, 2, 3, 4, 5].map((s) => `<option value="${s}"${s === kit.stars ? " selected" : ""}>${s}★</option>`).join("")}</select></div>
        <div class="bl-acts">
          <button id="blstart" type="button">Start over</button>
          <button id="blsave" class="primary" type="button"${hero ? "" : " disabled"}>Save kit</button>
        </div>
      </div>
      <p class="muted small" id="blstate">${c && c.stars !== kit.stars ? `${esc(c.name)} is ${c.stars}★ on the Characters tab; this kit is scored as ${kit.stars}★. ` : ""}${rec ? `Saved by ${esc(rec.updatedBy.split("@")[0])}, ${esc(new Date(rec.updated).toLocaleString())}.` : hero ? "Not built yet." : "Pick a hero to save this kit to them."}</p>
      <div class="bl-score" id="blscore"></div>
      <div class="bl-parts">${PARTS.map(([k, label]) => partCard(k, label)).join("")}</div>
    </section>`;
    wire();
    score();
  }

  function partCard(k, label) {
    const p = partOf(k);
    const on = fielded(k);
    const isSkill = k.startsWith("s");
    return `<article class="bl-part ${COLORS[k]}${on ? "" : " off"}" data-part="${k}">
      <header>
        <span class="bl-dot" aria-hidden="true"></span><b>${label}</b>
        <input class="bl-name" data-f="name" placeholder="Name" maxlength="60" value="${esc(p.name)}" aria-label="${label} name">
        <span class="bl-pp" data-pp="${k}"></span>
      </header>
      ${on ? "" : `<p class="muted small">${kit.stars}★ heroes don't field ${label.toLowerCase()}: it isn't scored.</p>`}
      <div class="bl-opts">
        ${k === "s1" ? `<span class="muted small">No cooldown · levels 1–${R.RUNGS.s1 + 1}</span>` : ""}
        ${k === "s2" || k === "s3" ? `<label>Cooldown at level 1 <input type="number" data-f="cooldown" min="1" max="12" value="${esc(p.cooldown)}"></label>
          <span class="muted small" data-cdmax="${k}"></span>` : ""}
        ${!isSkill ? `<label>Fires <select data-f="trigger">${Object.entries(R.TRIGGERS).map(([t, d]) => `<option value="${t}"${(p.trigger || "always-on") === t ? " selected" : ""}>${esc(d.label)} · ×${n0(d.rate)}</option>`).join("")}</select></label>
          <span class="muted small">${k === "positional" ? `Only in its hex (×${R.K.occupancy}). ` : ""}Doesn't level.</span>` : ""}
      </div>
      <ol class="bl-effs">${(p.effects || []).map((e, i) => effRow(k, e, i)).join("")}</ol>
      <button type="button" class="tiny" data-add="${k}">+ Add effect</button>
    </article>`;
  }

  function attrOptions(sel) {
    return Object.entries(R.CATEGORIES).map(([cat, label]) => {
      const list = R.ATTRIBUTES.filter((a) => a.cat === cat);
      return list.length ? `<optgroup label="${esc(label)}">${list.map((a) => `<option value="${a.id}"${a.id === sel ? " selected" : ""}>${esc(a.label)}</option>`).join("")}</optgroup>` : "";
    }).join("");
  }
  function effRow(k, e, i) {
    const a = R.ATTR[e.attr] || R.ATTR.damage;
    const val = (d) => (e.params && e.params[d.k] !== undefined ? e.params[d.k] : d.def);
    return `<li class="bl-eff" data-i="${i}">
      <div class="bl-row">
        <select data-e="attr" aria-label="Effect">${attrOptions(a.id)}</select>
        <button type="button" class="link danger" data-del="${i}" aria-label="Remove effect" title="Remove">✕</button>
      </div>
      <div class="bl-params">
        ${a.params.map((d) => `<label>${esc(d.label)}<input type="number" data-p="${d.k}" min="${d.min}" max="${d.max}" step="${d.step || 1}" value="${esc(val(d))}"></label>`).join("")}
        <label>Affects<select data-e="target">${Object.entries(R.TARGETS).map(([t, d]) => `<option value="${t}"${t === e.target ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</select></label>
        <label>When<select data-e="condition">${Object.entries(R.CONDITIONS).map(([t, d]) => `<option value="${t}"${t === (e.condition || "always") ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</select></label>
        ${a.chance ? `<label>Chance %<input type="number" data-e="chance" min="1" max="100" value="${esc(e.chance === undefined ? 50 : e.chance)}"></label>` : ""}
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
        const e1 = R.scoreEffect(lo.effects[i]), e2 = R.scoreEffect(hi.effects[i]);
        out.innerHTML = `<span class="num">${n0(e1.pp)} PP</span>${k.startsWith("s") ? `<span class="muted"> → </span><span class="num">${n0(e2.pp)}</span>` : ""} <span class="muted">· ${esc(e1.text)}${k.startsWith("s") && e2.text !== e1.text ? ` <span class="sk-up">→ ${esc(e2.text)}</span>` : ""}</span>`;
      });
    }
    const st = root.querySelector("#blsave");
    if (st) st.textContent = dirty() ? "Save kit" : "Saved";
    if (st) st.disabled = !hero || !dirty() || busy;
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
    {
      const k = card.dataset.part, p = partOf(k);
      for (const el of card.querySelectorAll("[data-f]")) {
        el.addEventListener("input", () => {
          const f = el.dataset.f;
          p[f] = f === "cooldown" ? Math.max(1, Number(el.value) || 1) : el.value;
          score();
        });
        if (el.tagName === "SELECT") el.onchange = () => { p[el.dataset.f] = el.value; score(); };
      }
      card.querySelector("[data-add]").onclick = () => {
        p.effects = p.effects || [];
        p.effects.push(k.startsWith("s") ? { attr: "damage", params: { mult: 100 }, target: "enemy" } : { attr: "statAtk", params: { amt: 10 }, target: "self" });
        rerender(k);
      };
      for (const li of card.querySelectorAll(".bl-eff")) {
        const e = p.effects[Number(li.dataset.i)];
        li.querySelector("[data-del]").onclick = () => { p.effects.splice(Number(li.dataset.i), 1); rerender(k); };
        li.querySelector('[data-e="attr"]').onchange = (ev) => {
          const a = R.ATTR[ev.target.value];
          e.attr = a.id; e.params = Object.fromEntries(a.params.map((d) => [d.k, d.def]));
          e.target = ["damage", "rider", "debuff", "control"].includes(a.cat) || ["oilslicked", "mark", "reposition"].includes(a.id) ? "enemy" : a.cat === "stat" ? "self" : "ally";
          if (a.chance) e.chance = 50; else delete e.chance;
          rerender(k, Number(li.dataset.i));
        };
        for (const sel of li.querySelectorAll('select[data-e="target"], select[data-e="condition"]')) sel.onchange = () => { e[sel.dataset.e] = sel.value; score(); };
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

  async function save() {
    if (!hero || busy) return;
    busy = true; score();
    const s = R.scoreKit(kit);
    try {
      const r = await V.api(`/api/kits/${encodeURIComponent(hero)}`, { method: "PUT", json: { kit, power: s.power, powerMax: s.max.power, rubric: R.VERSION } });
      kits = kits.filter((k) => k.char !== hero).concat([r.kit]);
      saved = JSON.stringify(kit);
      V.toast(`Saved ${charOf(hero).name}'s kit`);
      busy = false; render();
    } catch (e) { busy = false; score(); V.toast(e.message, true); }
  }

  window.Builder = { mount, unmount, dirty };
})();
