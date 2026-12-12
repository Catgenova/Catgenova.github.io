// AH Vault roadmap: how far the game is toward launch. A progress bar over every goal (benchmarks at 25, 50, 75 and
// 100%: pre-alpha, alpha, beta, launch), then the goals as a chart to tick: Heroes (each race, then each sect of it:
// design, kit, balance, battle art, portraits), Narration (ten chapters of twelve battles) and Production (the Play
// Store's steps and its 25 tester slots). A narration battle counts 3 toward the bar, every other goal 1. The ticks are kept by the Worker
// (/api/roadmap, a roadmap.json in the vault's Drive folder); the sects come from the Characters tab.
(function () {
  "use strict";
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
  const HERO_COLS = [
    ["design", "Design", "The sect's heroes are designed: at least one idle animation each"],
    ["kit", "Kit", "Every hero of the sect has a kit"],
    ["balance", "Balance", "The sect's kits are balanced"],
    ["battleart", "Battle Art", "The battle animations are done"],
    ["portraits", "Portraits", "The dialogue portraits are done"],
  ];
  const CHAPTERS = 10, BATTLES = 12, TESTERS = 25;
  const STORE = [
    ["account", "Developer account verified"],
    ["app", "App created in the Play Console"],
    ["listing", "Store listing written (name, short and full description)"],
    ["graphics", "Icon, feature graphic and screenshots uploaded"],
    ["privacy", "Privacy policy published and linked"],
    ["rating", "Content rating questionnaire done"],
    ["datasafety", "Data safety form done"],
    ["audience", "Target audience and ads declarations done"],
    ["bundle", "Signed app bundle uploaded"],
    ["internal", "Internal testing release out"],
    ["closed", "Closed testing release out"],
    ["fortnight", "Closed test run for 14 days"],
    ["access", "Production access granted"],
    ["launch", "Production release published"],
  ];
  const MARKS = [[25, "Pre-alpha"], [50, "Alpha"], [75, "Beta"], [100, "Launch"]];
  // The web game's three races, by sect. Newer sects have none on record: file them from the page.
  const KNOWN_RACE = {
    cryst: "Human", firetroupe: "Human", nightflower: "Human", reverence: "Human", whisperchime: "Human",
    gulldigger: "Avian", hollowbone: "Avian", phoenixcourt: "Avian", razorwings: "Avian", sunbrood: "Avian",
    emberpride: "Cat", nightbane: "Cat", stillwater: "Cat", sunpulse: "Cat", zephyrclaw: "Cat",
  };
  const NO_RACE = "No race yet";
  // Always offered in a sect's race drop-down, whether or not a sect is filed under them yet.
  const RACES = ["Avian", "Bear", "Boar", "Cat", "Drake", "Human", "Wolf"];

  let V, root = null, doc = { checks: {}, races: {} }, timer = 0;
  // Saves go to the Worker one at a time: it rewrites one file, so two saves at once would each start from the same
  // copy and the later would undo the earlier. Ticks made while a save is out wait in `pending` and all go in the
  // next one. `server` is the roadmap as the Worker last gave it; what is shown is that with the waiting changes on top.
  let server = { checks: {}, races: {} }, inflight = null, pending = { set: {}, races: {} }, saves = 0;
  const empty = (c) => !Object.keys(c.set).length && !Object.keys(c.races).length;
  const saving = { has: (k) => [inflight, pending].some((c) => c && (k.startsWith("race:") ? k.slice(5) in c.races : k in c.set)),
    get size() { const keys = new Set(); for (const c of [inflight, pending]) if (c) { for (const k in c.set) keys.add(k); for (const k in c.races) keys.add("race:" + k); } return keys.size; } };
  function current() {
    const d = { checks: { ...server.checks }, races: { ...server.races } };
    for (const c of [inflight, pending]) {
      if (!c) continue;
      for (const [k, on] of Object.entries(c.set)) { if (!on) delete d.checks[k]; else if (!d.checks[k]) d.checks[k] = { by: V.session().name || "you", at: new Date().toISOString() }; }
      for (const [k, race] of Object.entries(c.races)) d.races[k] = race;
    }
    return d;
  }

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const sectKey = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the roadmap…</p>`;
    try { await load(); } catch (e) { if (root) root.innerHTML = `<div class="panel center pad">Couldn't load the roadmap: ${esc(e.message)}</div>`; return; }
    draw();
    timer = setInterval(() => { if (document.visibilityState === "visible" && !inflight && empty(pending)) load().then(draw).catch(() => {}); }, 30000);
  }
  function unmount() { clearInterval(timer); root = null; }
  async function load() {
    const at = saves;
    const [res] = await Promise.all([V.api("/api/roadmap"), V.load()]);
    if (at === saves && !inflight) server = { checks: res.checks || {}, races: res.races || {} }; // not an answer older than a save
    doc = current();
  }

  // Every sect on the Characters tab: its name, its heroes' commonest element, how many heroes, and its race.
  function sects() {
    const by = new Map();
    for (const c of V.state().characters || []) {
      const key = sectKey(c.sect);
      if (!key) continue;
      const s = by.get(key) || { key, name: String(c.sect).trim(), heroes: 0, els: {} };
      s.heroes++;
      if (c.element) s.els[c.element] = (s.els[c.element] || 0) + 1;
      by.set(key, s);
    }
    const list = [...by.values()];
    for (const s of list) {
      s.element = Object.entries(s.els).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      s.race = doc.races[s.key] || KNOWN_RACE[s.key] || NO_RACE;
    }
    const el = (e) => (ELEMENTS.indexOf(e) + 1) || 9;
    return list.sort((a, b) => el(a.element) - el(b.element) || a.name.localeCompare(b.name));
  }

  // The whole chart: main sections of subsections of goal keys.
  function model() {
    const all = sects();
    const races = [...new Set(all.map((s) => s.race))].sort((a, b) => (a === NO_RACE) - (b === NO_RACE) || a.localeCompare(b));
    const heroes = races.map((race) => {
      const rows = all.filter((s) => s.race === race);
      // A race is owed a sect of every element: one it lacks is an Empty row, whose goals count and can't be ticked
      // until the sect exists.
      if (race !== NO_RACE) {
        for (const e of ELEMENTS) if (!rows.some((s) => s.element === e)) rows.push({ empty: true, key: `${sectKey(race)}_${e}`, element: e, name: "Empty" });
        rows.sort((a, b) => ELEMENTS.indexOf(a.element) - ELEMENTS.indexOf(b.element) || (a.empty ? 1 : 0) - (b.empty ? 1 : 0) || a.name.localeCompare(b.name));
      }
      return { race, rows, keys: rows.flatMap((s) => HERO_COLS.map(([id]) => `hero:${s.empty ? "empty" : s.key}:${s.empty ? s.key + "_" + id : id}`)) };
    });
    const chapters = Array.from({ length: CHAPTERS }, (_, i) => ({ n: i + 1, keys: Array.from({ length: BATTLES }, (_, b) => `narr:c${i + 1}:b${b + 1}`) }));
    const store = STORE.map(([id, label]) => ({ key: `prod:store:${id}`, label }));
    const testers = Array.from({ length: TESTERS }, (_, i) => `prod:tester:${i + 1}`);
    return {
      races: [...new Set([...RACES, ...all.map((s) => s.race).filter((r) => r !== NO_RACE)])].sort(), heroes, chapters, store, testers,
      heroKeys: heroes.flatMap((r) => r.keys), narrKeys: chapters.flatMap((c) => c.keys), prodKeys: [...store.map((s) => s.key), ...testers],
    };
  }
  const done = (keys) => keys.filter((k) => doc.checks[k]).length;
  // What a goal is worth toward the bar: a narration battle 3, everything else 1.
  const NARR_WEIGHT = 3;
  const weight = (k) => (k.startsWith("narr:") ? NARR_WEIGHT : 1);
  const points = (keys, ticked) => keys.reduce((n, k) => n + (!ticked || doc.checks[k] ? weight(k) : 0), 0);
  const pct = (keys) => (keys.length ? Math.floor((done(keys) / keys.length) * 100) : 0);
  const count = (keys) => `<span class="rm-count">${done(keys)}/${keys.length}</span>`;
  const mini = (keys) => `<span class="rm-mini" aria-hidden="true"><i style="width:${keys.length ? (done(keys) / keys.length) * 100 : 0}%"></i></span>`;

  function box(key, label) {
    const c = doc.checks[key];
    const when = c ? `${label}: ticked by ${c.by || "someone"}${c.at ? " on " + new Date(c.at).toLocaleDateString() : ""}` : label;
    return `<label class="rm-box${saving.has(key) ? " saving" : ""}" title="${esc(saving.has(key) ? label + ": saving…" : when)}"><input type="checkbox" data-key="${esc(key)}"${c ? " checked" : ""} aria-label="${esc(label)}"><span></span></label>`;
  }

  function draw() {
    if (!root) return;
    doc = current();
    const keep = window.scrollY;
    const m = model();
    const all = [...m.heroKeys, ...m.narrKeys, ...m.prodKeys];
    const p = all.length ? (points(all, true) / points(all)) * 100 : 0;
    const shown = Math.floor(p);
    const stage = [...MARKS].reverse().find(([at]) => p >= at);
    const next = MARKS.find(([at]) => p < at);

    const heroes = m.heroes.map((r) => `
      <section class="rm-sub">
        <h3>${esc(r.race)} ${count(r.keys)} ${mini(r.keys)}</h3>
        <div class="rm-scroll"><table class="rm-table">
          <thead><tr><th class="rm-name">Sect</th>${HERO_COLS.map(([, label, tip]) => `<th title="${esc(tip)}">${esc(label)}${label === "Design" ? `<small>at least 1 idle</small>` : ""}</th>`).join("")}<th class="rm-race">Race</th></tr></thead>
          <tbody>${r.rows.map((s) => s.empty ? `<tr class="rm-empty">
            <th class="rm-name"><span class="rm-el el-${esc(s.element)}" title="${esc(s.element)}"></span>Empty<small>${esc(s.element)} · no ${esc(r.race)} sect of this element yet</small></th>
            ${HERO_COLS.map(([, label]) => `<td><label class="rm-box off" title="${esc(`${label}: no ${s.element} ${r.race} sect yet`)}"><input type="checkbox" disabled aria-label="${esc(`Empty ${s.element} ${r.race} sect: ${label}`)}"><span></span></label></td>`).join("")}
            <td class="rm-race"></td>
          </tr>` : `<tr>
            <th class="rm-name"><span class="rm-el el-${esc(s.element)}" title="${esc(s.element)}"></span><a href="#/sects/${esc(s.key)}">${esc(s.name)}</a><small>${esc(s.element || "no element")} · ${s.heroes} hero${s.heroes === 1 ? "" : "es"}</small></th>
            ${HERO_COLS.map(([id, label]) => `<td>${box(`hero:${s.key}:${id}`, `${s.name}: ${label}`)}</td>`).join("")}
            <td class="rm-race${saving.has("race:" + s.key) ? " saving" : ""}"><select data-race="${esc(s.key)}" aria-label="${esc(s.name)}'s race">
              ${s.race === NO_RACE ? `<option value="" selected>Choose…</option>` : ""}
              ${m.races.map((x) => `<option${x === s.race ? " selected" : ""}>${esc(x)}</option>`).join("")}
              <option value="+">New race…</option>
            </select></td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>`).join("");

    const narration = `<section class="rm-sub">
        <div class="rm-scroll"><table class="rm-table rm-narr">
          <thead><tr><th class="rm-name">Chapter</th>${Array.from({ length: BATTLES }, (_, b) => `<th title="Battle ${b + 1}'s narration">${b + 1}</th>`).join("")}<th></th></tr></thead>
          <tbody>${m.chapters.map((c) => `<tr>
            <th class="rm-name">Chapter ${c.n}</th>
            ${c.keys.map((k, b) => `<td>${box(k, `Chapter ${c.n}, battle ${b + 1}: narration`)}</td>`).join("")}
            <td class="rm-tail">${count(c.keys)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>`;

    const storeKeys = m.store.map((s) => s.key);
    const production = `<section class="rm-sub">
        <h3>Play Store ${count([...storeKeys, ...m.testers])} ${mini([...storeKeys, ...m.testers])}</h3>
        <ul class="rm-list">${m.store.map((s) => `<li>${box(s.key, s.label)}<span>${esc(s.label)}</span></li>`).join("")}</ul>
        <h4>Tester slots ${count(m.testers)}</h4>
        <div class="rm-slots">${m.testers.map((k, i) => `<span class="rm-slot">${box(k, `Tester slot ${i + 1}`)}<b>${i + 1}</b></span>`).join("")}</div>
      </section>`;

    root.innerHTML = `<div class="rm">
      <div class="ab-bar"><span class="crumbs"><h1>Roadmap</h1><span class="sep">/</span><b>${done(all)} of ${all.length} goals</b></span>
        <span class="count">${stage ? esc(stage[1]) + " reached" : "before pre-alpha"}${next ? ` · ${esc(next[1])} at ${next[0]}%` : ""}</span></div>
      <div class="rm-top">
        <div class="rm-pct"><b>${shown}%</b><span>to launch</span></div>
        <div class="rm-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${shown}" aria-label="Progress to launch">
          <div class="rm-track"><i style="width:${p}%"></i></div>
          ${MARKS.map(([at, label]) => `<span class="rm-mark${p >= at ? " hit" : ""}" style="left:${at}%"><em></em><b>${esc(label)}</b><small>${at}%</small></span>`).join("")}
        </div>
      </div>
      <section class="rm-main"><h2>Heroes ${count(m.heroKeys)} ${mini(m.heroKeys)}</h2>${heroes || `<p class="muted pad">No sects yet: heroes with a sect on the Characters tab appear here.</p>`}</section>
      <section class="rm-main"><h2>Narration ${count(m.narrKeys)} ${mini(m.narrKeys)} <span class="rm-count">each battle counts ${NARR_WEIGHT} toward the bar</span></h2>${narration}</section>
      <section class="rm-main"><h2>Production ${count(m.prodKeys)} ${mini(m.prodKeys)}</h2>${production}</section>
      ${saving.size ? `<div class="rm-saving" role="status"><span class="spinner"></span> Saving${saving.size > 1 ? ` ${saving.size} changes` : ""}… keep going, nothing is lost</div>` : ""}
    </div>`;
    window.scrollTo(0, keep);

    root.querySelectorAll("input[data-key]").forEach((i) => i.addEventListener("change", () => tick(i.dataset.key, i.checked)));
    root.querySelectorAll("select[data-race]").forEach((s) => s.addEventListener("change", () => {
      let race = s.value;
      if (race === "+") race = (window.prompt("The new race's name") || "").replace(/\s+/g, " ").trim().slice(0, 30);
      if (!race) return draw();
      race = race[0].toUpperCase() + race.slice(1);
      pending.races[s.dataset.race] = race; draw(); pump();
    }));
  }

  function tick(key, on) { pending.set[key] = on; draw(); pump(); }

  // Sends what is waiting, one save at a time; the Worker's answer is the roadmap as it now stands (with other
  // people's ticks). A save that fails is dropped with a message, and its ticks go back to how they were.
  async function pump() {
    if (inflight || empty(pending)) return;
    inflight = pending; pending = { set: {}, races: {} };
    saves++;
    try {
      const res = await V.api("/api/roadmap", { method: "PUT", json: { ...(Object.keys(inflight.set).length ? { set: inflight.set } : {}), ...(Object.keys(inflight.races).length ? { races: inflight.races } : {}) } });
      server = { checks: res.checks || {}, races: res.races || {} };
    } catch (e) {
      const n = Object.keys(inflight.set).length + Object.keys(inflight.races).length;
      V.toast(`Couldn't save ${n === 1 ? "that change" : `those ${n} changes`}: ${e.message}`, "err");
    }
    inflight = null;
    draw();
    pump();
  }

  window.Roadmap = { mount, unmount };
})();
