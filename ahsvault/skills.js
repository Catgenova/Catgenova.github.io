// AH Vault skills: the scoring rubric (rubric.js) as a reference page, a
// pricer for single effects, scored example kits, and the queue of proposed
// attributes waiting for a weight.
(function () {
  "use strict";
  let V, R, root = null, props = [], loaded = false, editing = null;
  const SECTIONS = [["library", "Library"], ["pricer", "Price an effect"], ["timing", "Targets & timing"], ["examples", "Example kits"], ["proposals", "Proposals"]];
  const CAT_NEW = ["damage", "heal", "buff", "debuff", "control", "tempo", "stat", "other"];
  const pricer = { attr: "damage", params: {}, target: "enemy", condition: "always", chance: 100 };

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const n0 = (x) => (Math.round(x * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const pctTxt = (x) => `${Math.round(x * 100)}%`;
  const me = () => V.session().email;

  async function mount(el, opts) {
    unmount();
    V = window.Vault; R = window.Rubric;
    root = el;
    document.body.classList.add("wide");
    const sec = SECTIONS.some(([k]) => k === opts.section) ? opts.section : opts.attr ? "proposals" : "library";
    draw(sec, opts.attr);
    if (sec === "proposals") loadProps(opts.attr);
  }
  function unmount() { root = null; }

  async function loadProps(focus) {
    try { props = (await V.api("/api/attributes")).attributes; loaded = true; }
    catch (e) { if (root) V.toast("Couldn't load proposals: " + e.message, "err"); return; }
    if (root && cur === "proposals") draw("proposals", focus);
  }

  let cur = "library";
  function draw(sec, focus) {
    if (!root) return;
    cur = sec;
    const body = { library, pricer: pricerView, timing, examples, proposals }[sec](focus);
    root.innerHTML = `<div class="sk">
      <div class="ab-bar">
        <span class="crumbs"><h1>Skills</h1><span class="sep">/</span><b>Scoring rubric</b></span>
        <span class="spacer"></span>
        <span class="count" title="rubric.js version">rubric ${esc(R.VERSION)}</span>
      </div>
      <div class="sk-wrap">
        <nav class="sk-side" aria-label="Rubric sections">
          ${SECTIONS.map(([k, l]) => `<a class="opt${k === sec ? " on" : ""}" href="#/skills/${k}">${l}${k === "proposals" && loaded ? `<span class="n">${props.filter((p) => !p.withdrawn && !priced(p)).length || ""}</span>` : ""}</a>`).join("")}
          <div class="sk-unit">
            <b>1 PP</b> = 1% ATK of damage on one enemy.<br>An ordinary hit is <b>100 PP</b>.<br>Power 100 = the yardstick 3★ kit.
          </div>
        </nav>
        <div class="sk-main">${body}</div>
      </div>
    </div>`;
    wire(sec, focus);
  }

  // ------------------------------------------------------------ library
  // PP for one unit more of the first parameter: the attribute's exchange rate.
  function rate(a) {
    if (!a.params.length) return "";
    const p = Object.fromEntries(a.params.map((d) => [d.k, d.def]));
    const d = a.params[0];
    const step = d.step && d.step > 1 ? d.step : 1;
    const up = { ...p, [d.k]: d.def + step };
    const per = (a.value(up) - a.value(p)) / step;
    const unit = d.label.startsWith("%") ? `1${d.label}` : `1 ${d.label.replace(/^(\w+?)s\b/, "$1")}`;
    return `${n0(per)} PP per ${esc(unit)}`;
  }
  function attrRow(a) {
    const p = Object.fromEntries(a.params.map((d) => [d.k, d.def]));
    return `<tr>
      <td><b>${esc(a.label)}</b>${a.source === "custom" ? ` <span class="sk-chip custom" title="Added from proposal ${esc(a.proposal || "")}">custom</span>` : ""}
        ${a.game ? `<div class="sk-game" title="The web game's mechanic">${esc(a.game)}</div>` : ""}
        ${a.rationale ? `<div class="muted small">${esc(a.rationale)}</div>` : ""}</td>
      <td class="muted">${esc(a.text(p))}</td>
      <td class="num">${n0(a.value(p))}</td>
      <td class="muted small">${rate(a)}</td>
      <td class="small">${a.chance ? "chance × " + pctTxt(R.K.accuracy) : ""}</td>
    </tr>`;
  }
  function library() {
    const groups = Object.entries(R.CATEGORIES).map(([cat, label]) => {
      const list = R.ATTRIBUTES.filter((a) => a.cat === cat);
      if (!list.length) return "";
      return `<tbody><tr class="sk-cat"><th colspan="5">${esc(label)}<span class="muted"> ${CAT_NOTE[cat] || ""}</span></th></tr>${list.map(attrRow).join("")}</tbody>`;
    }).join("");
    return `<section class="sk-sec">
      <h2>Attribute library</h2>
      <p class="muted">Every effect a skill can have, priced in power points (PP) per cast on <i>one</i> target, before targeting, conditions and cooldown.
        The value column uses each attribute's default numbers. To price a specific version, use <a href="#/skills/pricer">Price an effect</a>.</p>
      <div class="scroll"><table class="sk-table">
        <thead><tr><th>Attribute</th><th>At its defaults</th><th class="num">PP</th><th>Exchange rate</th><th>Lands</th></tr></thead>
        ${groups}
      </table></div>
      ${principles()}
    </section>`;
  }
  const CAT_NOTE = {
    damage: "· the base currency",
    heal: "· one 25% heal = one ordinary hit",
    buff: `· credited ${pctTxt(R && R.K ? R.K.assist : 0.8)} of the damage they enable`,
    debuff: "· mirror of buffs, on enemies, with a chance to land",
    control: "· a skipped enemy turn",
    tempo: `· capped at ${pctTxt(R && R.K ? R.K.tempoCap : 0.6)} of a turn's output`,
    rider: "· extras on a skill's hit: set the size of the hit they ride",
    combo: "· worth what they set up: set how much of it there is",
    board: "· bodies and positions",
    stat: "· standing modifiers, priced per turn",
    signature: "· for effects the library can't express yet",
  };
  function principles() {
    const K = R.K;
    const rows = [
      ["One currency", "Damage, healing, mitigation and assist are all counted as HP and added together, so any two effects can be compared. Here the unit is 1% ATK of damage on one enemy."],
      ["Heals by output type", `Healers post about 4× the raw HP/s of damage dealers at the same strength, because heals are big numbers that overheal. So a ${K.healTurn}% max-HP heal on one ally is priced as one ordinary hit, and heals on several allies keep ${pctTxt(K.overheal)}.`],
      ["Assist", `A buff gets a share of the damage it helps land: ${pctTxt(K.assist)} of what it adds.`],
      ["Tempo cap", `Pushing an action bar is worth at most ${pctTxt(K.tempoCap)} of the turn it buys: a turn is never wholly somebody else's doing.`],
      ["Poison is damage", `Damage over time goes through DEF like everything else, so it is priced as damage, at ${pctTxt(K.dotDelay)} for arriving late. Burn scales with the target's max HP instead, priced like a %-max-HP hit for each stack, each turn.`],
      ["Full boards", `Measured 7 v 7. Each extra body an effect reaches is worth ${pctTxt(K.aoeDecay)} of the first (spread damage gets reduced, overkilled and split).`],
      ["Chance and resistance", `Debuffs and control land at the skill's own chance × ${pctTxt(K.accuracy)} accuracy against resistance.`],
    ];
    return `<h3>Where the weights come from</h3>
      <p class="muted small">From the web game's archetype balance sheet: every hero simulated 7 v 7 at max level, credited with what it did, in HP.</p>
      <dl class="sk-dl">${rows.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join("")}</dl>`;
  }

  // ------------------------------------------------------------ pricer
  function pricerView() {
    const a = R.ATTR[pricer.attr];
    const p = Object.fromEntries(a.params.map((d) => [d.k, pricer.params[d.k] !== undefined ? pricer.params[d.k] : d.def]));
    const allowed = Object.entries(R.TARGETS);
    const e = { attr: a.id, params: p, target: pricer.target, condition: pricer.condition, chance: pricer.chance };
    const s = R.scoreEffect(e);
    // What this effect adds to a kit's Power, alone, in each slot.
    const unit = R.yardstickPT();
    const shares = R.usageShares(["s1", "s2", "s3"], { s2: 3, s3: 5 });
    const slotPow = (sh) => (s.pp * sh / unit) * 100;
    return `<section class="sk-sec">
      <h2>Price an effect</h2>
      <p class="muted">Pick an attribute and its numbers. The price updates as you go; nothing is saved.</p>
      <div class="sk-pricer">
        <div class="sk-form">
          <label for="pa">Attribute</label>
          <select id="pa">${Object.entries(R.CATEGORIES).map(([cat, label]) => `<optgroup label="${esc(label)}">${R.ATTRIBUTES.filter((x) => x.cat === cat).map((x) => `<option value="${x.id}"${x.id === a.id ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</optgroup>`).join("")}</select>
          ${a.params.map((d) => `<label for="pp-${d.k}">${esc(d.label)}</label><input id="pp-${d.k}" data-k="${d.k}" type="number" min="${d.min}" max="${d.max}" step="${d.step || 1}" value="${esc(p[d.k])}">`).join("")}
          <label for="pt">Affects</label>
          <select id="pt">${allowed.map(([k, t]) => `<option value="${k}"${k === pricer.target ? " selected" : ""}>${esc(t.label)} · ×${n0(t.w())}</option>`).join("")}</select>
          <label for="pc">Condition</label>
          <select id="pc">${Object.entries(R.CONDITIONS).map(([k, c]) => `<option value="${k}"${k === pricer.condition ? " selected" : ""}>${esc(c.label)} · ${pctTxt(c.up)}</option>`).join("")}</select>
          ${a.chance ? `<label for="ph">Chance to land (%)</label><input id="ph" type="number" min="1" max="100" value="${esc(pricer.chance)}">` : ""}
        </div>
        <div class="sk-out">
          <div class="sk-big"><span class="num">${n0(s.pp)}</span> PP per cast</div>
          <p class="muted">${esc(s.text)}, ${esc((R.TARGETS[pricer.target] || {}).label || "").toLowerCase()}.
            That is ${(s.pp / R.K.hit).toFixed(2)}× an ordinary hit.</p>
          <table class="sk-table tight">
            <tr><td>Attribute value</td><td class="num">${n0(s.base)}</td></tr>
            <tr><td>× targeting</td><td class="num">${n0(s.w)}</td></tr>
            <tr><td>× condition</td><td class="num">${pctTxt(s.cond)}</td></tr>
            <tr><td>× chance and accuracy</td><td class="num">${pctTxt(s.chance)}</td></tr>
          </table>
          <h3>Added to a kit's Power</h3>
          <table class="sk-table tight">
            <tr><td>On skill 1 (used ${pctTxt(shares.s1)} of turns)</td><td class="num">+${n0(slotPow(shares.s1))}</td></tr>
            <tr><td>On skill 2, cooldown 3 (${pctTxt(shares.s2)})</td><td class="num">+${n0(slotPow(shares.s2))}</td></tr>
            <tr><td>On skill 3, cooldown 5 (${pctTxt(shares.s3)})</td><td class="num">+${n0(slotPow(shares.s3))}</td></tr>
            <tr><td>As a passive, each turn</td><td class="num">+${n0(slotPow(1))}</td></tr>
          </table>
          <p class="muted small">A 3★ kit totals 100 Power; a 5★, ${Math.round(100 * R.SHELF[5])}.</p>
        </div>
      </div>
    </section>`;
  }

  // ------------------------------------------------------------ targets & timing
  function timing() {
    const T = R.TARGETS;
    const cdRows = [2, 3, 4].map((c2) => `<tr><th>s2 cooldown ${c2}</th>${[4, 5, 6, 7].map((c3) => {
      const sh = R.usageShares(["s1", "s2", "s3"], { s2: c2, s3: c3 });
      return `<td class="num" title="skill 1 / skill 2 / skill 3">${pctTxt(sh.s1)} · ${pctTxt(sh.s2)} · ${pctTxt(sh.s3)}</td>`;
    }).join("")}</tr>`).join("");
    return `<section class="sk-sec">
      <h2>Star targets</h2>
      <p class="muted">A kit's Power is its per-turn value against the yardstick 3★ kit. Each star level has a target and a ±${pctTxt(R.K.band)} band.</p>
      <div class="sk-stars">${[1, 2, 3, 4, 5].map((s) => `<div class="sk-star"><b>${"★".repeat(s)}</b><span class="num">${Math.round(100 * R.SHELF[s])}</span>
        <span class="muted small">${Math.round(100 * R.SHELF[s] * (1 - R.K.band))}–${Math.round(100 * R.SHELF[s] * (1 + R.K.band))}</span>
        <span class="muted small">${R.SLOTS_BY_STARS[s].map((x) => x.toUpperCase()).join(" ")}</span></div>`).join("")}</div>
      <p class="muted small">On the balance sheet the web game's rarities aren't separated: its 3★ heroes average 1.42× their archetype's median and its 4★ 1.27×. The rebuild sets the ladder above instead. Every hero has a passive and a positional too.</p>

      <h2>Affects (targeting)</h2>
      <p class="muted">Bodies expected on a full 7-hero formation. Each extra body is worth ${pctTxt(R.K.aoeDecay)} of the first; picking the best target for you adds a little.</p>
      <div class="scroll"><table class="sk-table">
        <thead><tr><th>Affects</th><th>Side</th><th class="num">Bodies</th><th class="num">Weight</th></tr></thead>
        <tbody>${Object.values(T).map((t) => `<tr><td>${esc(t.label)}</td><td class="muted">${t.side === "ally" ? "allies" : "enemies"}</td><td class="num">${t.n}</td><td class="num">×${n0(t.w())}</td></tr>`).join("")}</tbody>
      </table></div>

      <h2>Cooldowns</h2>
      <p class="muted">Each turn a hero uses its best ready skill (3, then 2, then 1); skills 2 and 3 start on cooldown. Cooldown sets how much of the fight each skill gets.
        Skill 2: ${esc(R.COOLDOWN.s2.label)}. Skill 3: ${esc(R.COOLDOWN.s3.label)}. Skill 1 has none.</p>
      <div class="scroll"><table class="sk-table">
        <thead><tr><th>Share of turns: s1 · s2 · s3</th>${[4, 5, 6, 7].map((c) => `<th class="num">s3 cooldown ${c}</th>`).join("")}</tr></thead>
        <tbody>${cdRows}</tbody>
      </table></div>

      <h2>Conditions</h2>
      <p class="muted">A conditional effect is priced at how often its condition is on.</p>
      <div class="scroll"><table class="sk-table"><tbody>${Object.values(R.CONDITIONS).map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${pctTxt(c.up)}</td></tr>`).join("")}</tbody></table></div>

      <h2>Passive triggers</h2>
      <p class="muted">Passives are priced per turn: their effects × how often they fire per turn of the hero's. Positionals count ${pctTxt(R.K.occupancy)}, since they only work in their hex.</p>
      <div class="scroll"><table class="sk-table"><tbody>${Object.values(R.TRIGGERS).map((t) => `<tr><td>${esc(t.label)}</td><td class="num">×${n0(t.rate)}</td></tr>`).join("")}</tbody></table></div>
    </section>`;
  }

  // ------------------------------------------------------------ examples
  function meter(s) {
    const max = 160;
    const at = (v) => `${Math.min(100, (v / max) * 100)}%`;
    return `<div class="sk-meter" role="img" aria-label="Power ${n0(s.power)}, target ${n0(s.lo)} to ${n0(s.hi)}">
      <span class="band" style="left:${at(s.lo)};width:calc(${at(s.hi)} - ${at(s.lo)})"></span>
      <span class="bar ${s.verdict === "in band" ? "ok" : s.verdict}" style="width:${at(s.power)}"></span>
    </div>`;
  }
  const effList = (list) => list.map((e) => `<li>${esc(e.text)}${e.w && e.w !== 1 ? ` <span class="muted">×${n0(e.w)}</span>` : ""}${e.cond < 1 ? ` <span class="muted">· ${pctTxt(e.cond)} of the time</span>` : ""}${e.chance < 1 ? ` <span class="muted">· lands ${pctTxt(e.chance)}</span>` : ""} <span class="num muted">${n0(e.pp)} PP</span></li>`).join("");
  function kitCard(kit) {
    const s = R.scoreKit(kit);
    const row = (label, name, cast, extra, power, effects) => `<tr>
      <td><b>${esc(label)}</b> ${esc(name || "")}<ul class="sk-eff">${effList(effects)}</ul></td>
      <td class="num">${n0(cast)}</td><td class="num muted">${extra}</td><td class="num">${n0(power)}</td></tr>`;
    const slotRows = Object.entries(s.parts.skills).map(([k, p]) => {
      const sk = kit.skills[k];
      return row(k.toUpperCase(), sk.name, p.cast, `${pctTxt(p.share)}${sk.cooldown ? ` · cd ${sk.cooldown}` : ""}`, p.power, p.effects);
    }).join("");
    return `<article class="sk-kit">
      <header><h3>${esc(kit.name)}</h3><span class="sk-chip ${s.verdict === "in band" ? "ok" : s.verdict}">${s.verdict === "in band" ? "in band" : s.verdict === "over" ? "too strong" : "too weak"}</span>
        <span class="sk-pow"><b class="num">${n0(s.power)}</b> <span class="muted">/ ${Math.round(s.target)} target</span></span></header>
      ${meter(s)}
      <div class="scroll"><table class="sk-table">
        <thead><tr><th>Part</th><th class="num">PP per use</th><th class="num">Used</th><th class="num">Power</th></tr></thead>
        <tbody>${slotRows}
          ${row("Passive", kit.passive.name, s.parts.passive.cast, `×${n0(s.parts.passive.rate)}/turn`, s.parts.passive.power, s.parts.passive.effects)}
          ${row("Positional", kit.positional.name, s.parts.positional.cast, pctTxt(R.K.occupancy), s.parts.positional.power, s.parts.positional.effects)}
        </tbody>
      </table></div>
      ${s.warnings.length ? `<ul class="sk-warn">${s.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
    </article>`;
  }
  function examples() {
    return `<section class="sk-sec">
      <h2>Example kits</h2>
      <p class="muted">Made-up kits, not heroes, scored by the rubric. The yardstick defines Power 100; the others show a kit under, over and in band.
        The skill builder will score real kits the same way as you build them.</p>
      ${R.EXAMPLES.map(kitCard).join("")}
    </section>`;
  }

  // ------------------------------------------------------------ proposals
  const priced = (p) => R.ATTRIBUTES.find((a) => a.proposal === p.id);
  function propCard(p, focus) {
    const lib = priced(p);
    const status = p.withdrawn ? ["withdrawn", "Withdrawn"] : lib ? ["ok", "Priced · in the library"] : ["wait", "Waiting for a weight"];
    const mine = p.proposedBy === me();
    const who = mine ? "you" : (p.proposedBy || "").split("@")[0];
    let priceHTML = "";
    if (lib) {
      const d = Object.fromEntries(lib.params.map((x) => [x.k, x.def]));
      priceHTML = `<p class="sk-price"><b class="num">${n0(lib.value(d))} PP</b> at its defaults (${esc(lib.text(d))})${lib.params.length ? ` · ${rate(lib)}` : ""}</p>
        ${lib.rationale ? `<p class="muted small">${esc(lib.rationale)}</p>` : ""}`;
    }
    return `<article class="sk-prop${p.id === focus ? " focus" : ""}" id="attr-${esc(p.id)}">
      <header><b>${esc(p.name)}</b><span class="sk-chip">${esc(p.category)}</span><span class="sk-chip ${status[0]}">${status[1]}</span>
        <span class="spacer"></span><span class="muted small mono">${esc(p.id)} · ${esc(who)} · ${esc(new Date(p.proposed).toLocaleDateString())}</span></header>
      <p>${esc(p.description)}</p>
      ${p.example ? `<p class="muted small">Example: ${esc(p.example)}</p>` : ""}
      ${priceHTML}
      ${!p.withdrawn && !lib ? `<div class="row"><button class="tiny" data-edit="${esc(p.id)}">Edit</button><button class="tiny danger" data-withdraw="${esc(p.id)}">Withdraw</button></div>` : ""}
    </article>`;
  }
  function proposals(focus) {
    const ed = editing ? props.find((p) => p.id === editing) : null;
    const open = props.filter((p) => !p.withdrawn && !priced(p));
    const done = props.filter((p) => !p.withdrawn && priced(p));
    const gone = props.filter((p) => p.withdrawn);
    return `<section class="sk-sec">
      <h2>Propose an attribute</h2>
      <p class="muted">Describe an effect the library can't express. It isn't usable in kits until it has been given a weight in the same currency as the rest, with the reasoning written down.
        Proposals are kept on the Sheet's Attributes tab.</p>
      <form class="sk-propform" id="pf">
        <div class="grid2">
          <div><label for="pfn">Name</label><input id="pfn" maxlength="80" required value="${esc(ed ? ed.name : "")}" placeholder="e.g. Mark for death"></div>
          <div><label for="pfc">Category</label><select id="pfc">${CAT_NEW.map((c) => `<option${ed && ed.category === c ? " selected" : ""}>${c}</option>`).join("")}</select></div>
        </div>
        <label for="pfd">What it does</label>
        <textarea id="pfd" rows="3" maxlength="2000" required placeholder="The rule, in game terms: what triggers it, who it affects, how much and for how long.">${esc(ed ? ed.description : "")}</textarea>
        <label for="pfe">Example on a skill (optional)</label>
        <input id="pfe" maxlength="500" value="${esc(ed ? ed.example : "")}" placeholder="e.g. Skill 3: 180% ATK to one enemy, then mark it for 2 turns">
        <div class="row"><button class="primary" type="submit">${ed ? "Save changes" : "Propose"}</button>${ed ? `<button type="button" id="pfx">Cancel</button>` : ""}</div>
      </form>
      ${!loaded ? `<p class="muted"><span class="spinner"></span> Loading proposals…</p>` : `
      <h2>Waiting for a weight <span class="muted">${open.length}</span></h2>
      ${open.map((p) => propCard(p, focus)).join("") || `<p class="muted">None waiting.</p>`}
      ${done.length ? `<h2>In the library <span class="muted">${done.length}</span></h2>${done.map((p) => propCard(p, focus)).join("")}` : ""}
      ${gone.length ? `<details class="sk-gone"><summary>Withdrawn (${gone.length})</summary>${gone.map((p) => propCard(p, focus)).join("")}</details>` : ""}`}
    </section>`;
  }

  // ------------------------------------------------------------ wiring
  function wire(sec, focus) {
    const $ = (s) => root.querySelector(s);
    if (sec === "pricer") {
      const redraw = () => { const y = root.querySelector(".sk-main").scrollTop; draw("pricer"); root.querySelector(".sk-main").scrollTop = y; };
      $("#pa").onchange = (e) => { pricer.attr = e.target.value; pricer.params = {}; const a = R.ATTR[pricer.attr];
        pricer.target = ["damage", "rider", "debuff", "control"].includes(a.cat) || ["oilslicked", "mark", "reposition"].includes(a.id) ? "enemy" : a.cat === "stat" ? "self" : "ally"; redraw(); $("#pa").focus(); };
      for (const i of root.querySelectorAll("[data-k]")) i.onchange = () => { pricer.params[i.dataset.k] = Number(i.value); redraw(); $(`#pp-${i.dataset.k}`).focus(); };
      $("#pt").onchange = (e) => { pricer.target = e.target.value; redraw(); $("#pt").focus(); };
      $("#pc").onchange = (e) => { pricer.condition = e.target.value; redraw(); $("#pc").focus(); };
      if ($("#ph")) $("#ph").onchange = (e) => { pricer.chance = Math.max(1, Math.min(100, Number(e.target.value) || 100)); redraw(); $("#ph").focus(); };
    }
    if (sec === "proposals") {
      $("#pf").onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: $("#pfn").value, category: $("#pfc").value, description: $("#pfd").value, example: $("#pfe").value };
        const btn = $("#pf button[type=submit]"); btn.disabled = true;
        try {
          if (editing) {
            const r = await V.api(`/api/attributes/${encodeURIComponent(editing)}`, { method: "PUT", json: body });
            props = props.map((p) => (p.id === editing ? r.attribute : p)); editing = null;
            V.toast("Saved");
          } else {
            const r = await V.api("/api/attributes", { method: "POST", json: body });
            props.push(r.attribute);
            V.toast(`Proposed (${r.attribute.id}). It needs a weight before it can go in a kit.`);
          }
          draw("proposals");
        } catch (err) { btn.disabled = false; V.toast(err.message, "err"); }
      };
      if ($("#pfx")) $("#pfx").onclick = () => { editing = null; draw("proposals"); };
      for (const b of root.querySelectorAll("[data-edit]")) b.onclick = () => { editing = b.dataset.edit; draw("proposals"); $("#pfn").focus(); };
      for (const b of root.querySelectorAll("[data-withdraw]")) b.onclick = async () => {
        const p = props.find((x) => x.id === b.dataset.withdraw);
        const ok = await V.confirmBox({ title: `Withdraw "${p.name}"?`, body: "It moves to the withdrawn list and stays on the Sheet.", ok: "Withdraw", danger: true });
        if (!ok) return;
        try {
          const r = await V.api(`/api/attributes/${encodeURIComponent(p.id)}`, { method: "PUT", json: { withdrawn: true } });
          props = props.map((x) => (x.id === p.id ? r.attribute : x));
          if (editing === p.id) editing = null;
          draw("proposals");
        } catch (err) { V.toast(err.message, "err"); }
      };
      if (focus) { const el = root.querySelector(`#attr-${CSS.escape(focus)}`); if (el) el.scrollIntoView({ block: "center" }); }
    }
  }

  window.Skills = { mount, unmount };
})();
