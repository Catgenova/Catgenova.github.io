// AH Vault roadmap: how far the game is toward launch. A progress bar over every goal (benchmarks at 60, 70, 80 and
// 100%: pre-alpha, alpha, beta, launch; the owner set them on 2026-12-14), then the goals as a chart to tick: Heroes (each race, then each sect of it:
// design, kit, balance, battle art, portraits, lore), Narration (ten chapters of twelve battles) and Production (the Play
// Store's steps and its 25 tester slots). Every goal weighs the same. Loot Bosses sits under Heroes: a boss a race
// (from the Bosses tab), the same five marks, and an Empty row for a race with no boss yet. The ticks are kept by the Worker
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
  // A sect's row has a sixth mark, Lore (the owner, 2026-12-18); the bosses keep the five. Lore isn't ticked by hand:
  // it ticks itself once every hero of the sect has lore written on the Characters tab (`auto`, filled by sects()).
  const SECT_COLS = [...HERO_COLS, ["lore", "Lore", "Every hero of the sect has its lore written"]];
  const CHAPTERS = 10, BATTLES = 12, TESTERS = 25;
  // Bosses that are owed and not made yet: so many Empty rows each (counted, not tickable), under the heroes' five marks.
  const SLOT_SECTIONS = [["eboss", "Elemental Bosses", "elemental boss", 5], ["dboss", "Dungeon Bosses", "dungeon boss", 5], ["wboss", "World Bosses", "world boss", 5], ["gboss", "Guild Bosses", "guild boss", 5]];
  // The game's Unity scenes (ahsummoners-unity, Assets/AHS/Scenes), in build order: add a new scene here.
  const SCENES = ["Boot", "MainMenu", "Campaign", "Battle", "Summon", "Quests", "Heroes", "Formation", "Challenge", "Settings", "Shop", "Passes", "Blacksmith", "Arena", "Events", "Stories",
    "Mail", "Notifications", "Profile", "Menu", "Archives", "Festival", "Raid", "Guild", "WorldBoss", "Social"];
  const EVENTS = [["winter", "Winter"], ["newyear", "New Year's"], ["valentines", "Valentines"], ["spring", "Spring"], ["summer", "Summer"], ["fall", "Fall"], ["halloween", "Halloween"]];
  const EVENT_COLS = [["boss", "Boss"], ["currency", "Currency"], ["store", "Store"]];
  // The MC's portraits, from the MC tab by number: m-001 to m-008 are the eight a player starts with (the game's
  // Account.StarterPortraits), and twelve more are owed. A number with no portrait yet is an Empty row.
  const MC_STARTERS = 8, MC_OWED = 20;
  const MC_COLS = [["condition", "Condition"], ["design", "Design"], ["battleart", "Battle Art"], ["portraits", "Portraits"]];
  const UI_COLS = [["background", "Background"], ["wireframe", "Wireframe"], ["buttons", "Buttons"]];
  const STORES = [["event", "Event Store"], ["gem", "Gem Store"], ["cash", "Cash Store"]];
  const STORE_COLS = [["content", "Content"], ["balance", "Balance"], ["cost", "Cost"]];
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
  const MARKS = [[60, "Pre-alpha"], [70, "Alpha"], [80, "Beta"], [100, "Launch"]];
  // The web game's three races, by sect. Newer sects have none on record: file them from the page.
  const KNOWN_RACE = {
    crystalbound: "Human", firetroupe: "Human", nightflower: "Human", reverence: "Human", whisperchime: "Human",
    gulldigger: "Avian", hollowbone: "Avian", phoenixcourt: "Avian", razorwings: "Avian", sunbrood: "Avian",
    emberpride: "Cat", nightbane: "Cat", stillwater: "Cat", sunpulse: "Cat", zephyrclaw: "Cat",
  };
  const NO_RACE = "No race yet";
  const KNOWN_BOSS_RACE = { rime: "Bear" }; // by name, until it is filed from the page
  const bossRaceKey = (id) => "boss_" + String(id).toLowerCase().replace(/[^a-z0-9-]/g, "");
  // Always offered in a sect's race drop-down, whether or not a sect is filed under them yet.
  const RACES = ["Avian", "Bear", "Boar", "Cat", "Drake", "Human", "Wolf"];

  let V, root = null, doc = { checks: {}, races: {} }, timer = 0, auto = {};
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
      const s = by.get(key) || { key, name: String(c.sect).trim(), heroes: 0, lore: 0, els: {} };
      s.heroes++;
      if (String(c.lore || "").trim()) s.lore++; // Lore ticks itself when this reaches the sect's heroes
      if (c.element) s.els[c.element] = (s.els[c.element] || 0) + 1;
      by.set(key, s);
    }
    const list = [...by.values()];
    auto = {};
    for (const s of list) {
      auto[`hero:${s.key}:lore`] = s.lore === s.heroes;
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
      return { race, rows, keys: rows.flatMap((s) => SECT_COLS.map(([id]) => `hero:${s.empty ? "empty" : s.key}:${s.empty ? s.key + "_" + id : id}`)) };
    });
    // Loot bosses: every race is owed one. A race's bosses, or an Empty row; bosses with no race last.
    const bossList = (V.state().bosses || []).map((b) => ({ id: b.id, name: b.name || b.id, raceKey: bossRaceKey(b.id),
      race: doc.races[bossRaceKey(b.id)] || KNOWN_BOSS_RACE[sectKey(b.name)] || NO_RACE }));
    const allRaces = [...new Set([...RACES, ...all.map((s) => s.race), ...bossList.map((b) => b.race)].filter((r) => r !== NO_RACE))].sort();
    const bosses = [];
    for (const race of allRaces) {
      const mine = bossList.filter((b) => b.race === race).sort((a, b) => a.name.localeCompare(b.name));
      if (mine.length) bosses.push(...mine); else bosses.push({ empty: true, race, key: sectKey(race) });
    }
    bosses.push(...bossList.filter((b) => b.race === NO_RACE));
    const bossKeys = bosses.flatMap((b) => HERO_COLS.map(([id]) => (b.empty ? `boss:empty:${b.key}_${id}` : `boss:${String(b.id).toLowerCase()}:${id}`)));
    const slots = SLOT_SECTIONS.map(([id, title, what, n]) => ({ id, title, what, n, keys: Array.from({ length: n }, (_, i) => HERO_COLS.map(([c]) => `${id}:empty:${i + 1}_${c}`)).flat() }));
    const eventKeys = EVENTS.flatMap(([e]) => EVENT_COLS.map(([c]) => `event:${e}:${c}`));
    const mcReal = new Map((V.state().mc || []).map((x) => [Number(String(x.id).replace(/\D/g, "")) || 0, x]));
    const mcRows = [];
    for (let n = 1; n <= Math.max(MC_OWED, ...mcReal.keys()); n++) {
      const x = mcReal.get(n), kind = n <= MC_STARTERS ? `Starter ${n}` : `Additional ${n - MC_STARTERS}`;
      if (n > MC_OWED && !x) continue;
      mcRows.push(x ? { id: String(x.id).toLowerCase(), name: x.name || x.id, code: x.id, kind } : { empty: true, id: `${n}`, kind });
    }
    const mcKeyOf = (r, c) => (r.empty ? `mc:empty:${r.id}_${c}` : `mc:${r.id}:${c}`);
    const mcKeys = mcRows.flatMap((r) => MC_COLS.map(([c]) => mcKeyOf(r, c)));
    const uiKeys = SCENES.flatMap((sc) => UI_COLS.map(([c]) => `ui:${sc.toLowerCase()}:${c}`));
    const econKeys = STORES.flatMap(([sid]) => STORE_COLS.map(([cid]) => `econ:${sid}:${cid}`));
    const chapters = Array.from({ length: CHAPTERS }, (_, i) => ({ n: i + 1, keys: Array.from({ length: BATTLES }, (_, b) => `narr:c${i + 1}:b${b + 1}`) }));
    const store = STORE.map(([id, label]) => ({ key: `prod:store:${id}`, label }));
    const testers = Array.from({ length: TESTERS }, (_, i) => `prod:tester:${i + 1}`);
    return {
      races: allRaces, heroes, bosses, bossKeys, slots, slotKeys: slots.flatMap((x) => x.keys), uiKeys, mcKeys, mcRows, mcKeyOf, eventKeys, econKeys, chapters, store, testers,
      heroKeys: heroes.flatMap((r) => r.keys), narrKeys: chapters.flatMap((c) => c.keys), prodKeys: [...store.map((s) => s.key), ...testers],
    };
  }
  // A goal that ticks itself (a sect's Lore) is done when the vault says so; any other when someone ticked it.
  const done = (keys) => keys.filter((k) => (k in auto ? auto[k] : doc.checks[k])).length;
  const autoBox = (key, label, note) => `<label class="rm-box auto" title="${esc(`${label} · ${note} · ticks itself`)}"><input type="checkbox" disabled data-auto="${esc(key)}"${auto[key] ? " checked" : ""} aria-label="${esc(label)}"><span></span></label>`;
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
    const all = [...m.heroKeys, ...m.mcKeys, ...m.bossKeys, ...m.slotKeys, ...m.narrKeys, ...m.uiKeys, ...m.eventKeys, ...m.econKeys, ...m.prodKeys];
    const p = all.length ? (done(all) / all.length) * 100 : 0;
    const shown = Math.floor(p);
    const stage = [...MARKS].reverse().find(([at]) => p >= at);
    const next = MARKS.find(([at]) => p < at);

    const heroes = m.heroes.map((r) => `
      <section class="rm-sub">
        <h3>${esc(r.race)} ${count(r.keys)} ${mini(r.keys)}</h3>
        <div class="rm-scroll"><table class="rm-table">
          <thead><tr><th class="rm-name">Sect</th>${SECT_COLS.map(([, label, tip]) => `<th title="${esc(tip)}">${esc(label)}${label === "Design" ? `<small>at least 1 idle</small>` : ""}</th>`).join("")}<th class="rm-race">Race</th></tr></thead>
          <tbody>${r.rows.map((s) => s.empty ? `<tr class="rm-empty">
            <th class="rm-name"><span class="rm-el el-${esc(s.element)}" title="${esc(s.element)}"></span>Empty<small>${esc(s.element)} · no ${esc(r.race)} sect of this element yet</small></th>
            ${SECT_COLS.map(([, label]) => `<td><label class="rm-box off" title="${esc(`${label}: no ${s.element} ${r.race} sect yet`)}"><input type="checkbox" disabled aria-label="${esc(`Empty ${s.element} ${r.race} sect: ${label}`)}"><span></span></label></td>`).join("")}
            <td class="rm-race"></td>
          </tr>` : `<tr>
            <th class="rm-name"><span class="rm-el el-${esc(s.element)}" title="${esc(s.element)}"></span><a href="#/sects/${esc(s.key)}">${esc(s.name)}</a><small>${esc(s.element || "no element")} · ${s.heroes} hero${s.heroes === 1 ? "" : "es"}</small></th>
            ${SECT_COLS.map(([id, label]) => `<td>${id === "lore" ? autoBox(`hero:${s.key}:lore`, `${s.name}: ${label}`, `${s.lore} of ${s.heroes} heroes have lore written`) : box(`hero:${s.key}:${id}`, `${s.name}: ${label}`)}</td>`).join("")}
            <td class="rm-race${saving.has("race:" + s.key) ? " saving" : ""}"><select data-race="${esc(s.key)}" aria-label="${esc(s.name)}'s race">
              ${s.race === NO_RACE ? `<option value="" selected>Choose…</option>` : ""}
              ${m.races.map((x) => `<option${x === s.race ? " selected" : ""}>${esc(x)}</option>`).join("")}
              <option value="+">New race…</option>
            </select></td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>`).join("");

    const bossRows = `<section class="rm-sub">
        <div class="rm-scroll"><table class="rm-table">
          <thead><tr><th class="rm-name">Boss</th>${HERO_COLS.map(([, label]) => `<th>${esc(label)}</th>`).join("")}<th class="rm-race">Race</th></tr></thead>
          <tbody>${m.bosses.map((b) => b.empty ? `<tr class="rm-empty">
            <th class="rm-name">Empty<small>${esc(b.race)} · no ${esc(b.race)} boss yet</small></th>
            ${HERO_COLS.map(([, label]) => `<td><label class="rm-box off" title="${esc(`${label}: no ${b.race} boss yet`)}"><input type="checkbox" disabled aria-label="${esc(`Empty ${b.race} boss: ${label}`)}"><span></span></label></td>`).join("")}
            <td class="rm-race"></td>
          </tr>` : `<tr>
            <th class="rm-name"><a href="#/bosses/${esc(b.id)}">${esc(b.name)}</a><small>${esc(b.race)}</small></th>
            ${HERO_COLS.map(([id, label]) => `<td>${box(`boss:${String(b.id).toLowerCase()}:${id}`, `${b.name}: ${label}`)}</td>`).join("")}
            <td class="rm-race${saving.has("race:" + b.raceKey) ? " saving" : ""}"><select data-race="${esc(b.raceKey)}" aria-label="${esc(b.name)}'s race">
              ${b.race === NO_RACE ? `<option value="" selected>Choose…</option>` : ""}
              ${m.races.map((x) => `<option${x === b.race ? " selected" : ""}>${esc(x)}</option>`).join("")}
              <option value="+">New race…</option>
            </select></td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>`;

    const slotRows = (x) => `<section class="rm-sub">
        <div class="rm-scroll"><table class="rm-table">
          <thead><tr><th class="rm-name">Boss</th>${HERO_COLS.map(([, label]) => `<th>${esc(label)}</th>`).join("")}<th class="rm-race"></th></tr></thead>
          <tbody>${Array.from({ length: x.n }, (_, i) => `<tr class="rm-empty">
            <th class="rm-name">Empty<small>${esc(x.what)} ${i + 1} · not made yet</small></th>
            ${HERO_COLS.map(([, label]) => `<td><label class="rm-box off" title="${esc(`${label}: ${x.what} ${i + 1} isn't made yet`)}"><input type="checkbox" disabled aria-label="${esc(`Empty ${x.what} ${i + 1}: ${label}`)}"><span></span></label></td>`).join("")}
            <td class="rm-race"></td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>`;
    const slotSections = m.slots.map((x) => `<section class="rm-main" data-section="${x.id}"><h2>${esc(x.title)} ${count(x.keys)} ${mini(x.keys)}</h2>${slotRows(x)}</section>`).join("");

    const ui = `<section class="rm-sub">
        <div class="rm-scroll"><table class="rm-table rm-ui">
          <thead><tr><th class="rm-name">Scene</th>${UI_COLS.map(([, label]) => `<th>${esc(label)}</th>`).join("")}<th></th></tr></thead>
          <tbody>${SCENES.map((sc) => { const keys = UI_COLS.map(([c]) => `ui:${sc.toLowerCase()}:${c}`); return `<tr>
            <th class="rm-name">${esc(sc)}</th>
            ${UI_COLS.map(([c, label]) => `<td>${box(`ui:${sc.toLowerCase()}:${c}`, `${sc}: ${label}`)}</td>`).join("")}
            <td class="rm-tail">${count(keys)}</td>
          </tr>`; }).join("")}</tbody>
        </table></div>
      </section>`;

    const events = EVENTS.map(([eid, name]) => {
      const keys = EVENT_COLS.map(([c]) => `event:${eid}:${c}`);
      return `<section class="rm-sub">
        <h3>${esc(name)} ${count(keys)} ${mini(keys)}</h3>
        <ul class="rm-list rm-row">${EVENT_COLS.map(([c, label]) => `<li>${box(`event:${eid}:${c}`, `${name}: ${label}`)}<span>${esc(label)}</span></li>`).join("")}</ul>
      </section>`;
    }).join("");

    const mc = `<section class="rm-sub">
        <div class="rm-scroll"><table class="rm-table rm-ui">
          <thead><tr><th class="rm-name">MC</th>${MC_COLS.map(([, label]) => `<th>${esc(label)}</th>`).join("")}<th></th></tr></thead>
          <tbody>${m.mcRows.map((r) => { const keys = MC_COLS.map(([c]) => m.mcKeyOf(r, c)); return r.empty ? `<tr class="rm-empty">
            <th class="rm-name">Empty<small>${esc(r.kind)} · not on the MC tab yet</small></th>
            ${MC_COLS.map(([, label]) => `<td><label class="rm-box off" title="${esc(`${label}: ${r.kind} isn't on the MC tab yet`)}"><input type="checkbox" disabled aria-label="${esc(`Empty ${r.kind}: ${label}`)}"><span></span></label></td>`).join("")}
            <td class="rm-tail">${count(keys)}</td>
          </tr>` : `<tr>
            <th class="rm-name"><a href="#/mc/${esc(r.code)}">${esc(r.name)}</a><small>${esc(r.kind)}${r.name !== r.code ? " · " + esc(r.code) : ""}</small></th>
            ${MC_COLS.map(([c, label]) => `<td>${box(m.mcKeyOf(r, c), `${r.name}: ${label}`)}</td>`).join("")}
            <td class="rm-tail">${count(keys)}</td>
          </tr>`; }).join("")}</tbody>
        </table></div>
      </section>`;

    const economy = STORES.map(([sid, name]) => {
      const keys = STORE_COLS.map(([cid]) => `econ:${sid}:${cid}`);
      return `<section class="rm-sub">
        <h3>${esc(name)} ${count(keys)} ${mini(keys)}</h3>
        <ul class="rm-list rm-row">${STORE_COLS.map(([cid, label]) => `<li>${box(`econ:${sid}:${cid}`, `${name}: ${label}`)}<span>${esc(label)}</span></li>`).join("")}</ul>
      </section>`;
    }).join("");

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
      <section class="rm-main" data-section="mc"><h2>MC ${count(m.mcKeys)} ${mini(m.mcKeys)}</h2>${mc}</section>
      <section class="rm-main" data-section="loot"><h2>Loot Bosses ${count(m.bossKeys)} ${mini(m.bossKeys)}</h2>${bossRows}</section>
      ${slotSections}
      <section class="rm-main"><h2>Narration ${count(m.narrKeys)} ${mini(m.narrKeys)}</h2>${narration}</section>
      <section class="rm-main" data-section="ui"><h2>UI ${count(m.uiKeys)} ${mini(m.uiKeys)}</h2>${ui}</section>
      <section class="rm-main" data-section="events"><h2>Events ${count(m.eventKeys)} ${mini(m.eventKeys)}</h2>${events}</section>
      <section class="rm-main" data-section="economy"><h2>Economy ${count(m.econKeys)} ${mini(m.econKeys)}</h2>${economy}</section>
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

  window.Roadmap = { mount, unmount, knownRace: KNOWN_RACE, knownBossRace: KNOWN_BOSS_RACE };
})();
