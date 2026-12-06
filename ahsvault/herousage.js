// AH Vault hero usage for AH Summoners: how often each hero fights, and wins, in each mode of the game (the Endless
// Tower, every loot and elemental boss, dungeons, the campaign, trials, ranked arena, the raid, the guild boss…), over
// the last days; with them, what decides a fight: win rates with and without a hero, owners against users, the pairs
// fielded together, stars, level, damage and healing, turns to win and where players' ladders stop, pacts, the team's
// element and the arena's defenses. The game server counts every fight it runs (private.hero_usage, mode_fights,
// hero_pairs, fight_facets: counts only, no players, test accounts left out); owners, defenses and ladder bests are read
// live from the saves. The Worker reads all of it through the game's `moderation` function (hero-usage).
(function () {
  "use strict";
  const MODES = {
    tower: "Endless Tower", loot: "Loot bosses", elemental: "Elemental bosses", dungeon: "Dungeons", campaign: "Campaign",
    trial: "Element Trials", pvp: "Ranked arena (PvP)", raid: "Raid", guildboss: "Guild boss", rift: "World Rift",
    story: "Hero stories", festival: "Festival", event: "Limited event",
  };
  const PACTS = { none: "No pact", iron: "Iron Hide", fury: "Fury", haste: "Haste", titan: "Titan", few: "Short-handed", clock: "Against the Clock" };
  const LADDERS = ["tower", "loot", "elemental", "dungeon", "trial"];
  let V, root = null, data = null, days = 7, mode = "", key = "", sort = "fights", names = {};

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const num = (n) => Number(n || 0).toLocaleString();
  const short = (n) => { n = Number(n || 0); return n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e4 ? Math.round(n / 1e3) + "k" : Math.round(n).toLocaleString(); };
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 + "%" : "–");
  const avg = (sum, n, d = 1) => (n ? (Math.round((sum / n) * 10 ** d) / 10 ** d).toLocaleString() : "–");
  const modeName = (m) => MODES[m] || m;
  const heroName = (id) => names[id] || id;
  // Boss and dungeon keys are the game's ids (loot_dragon…); a story's key is a hero.
  const keyName = (m, k) => (!k ? "" : m === "story" ? heroName(k) : k.replace(/^(loot|elemental|dungeon|trial|raid|guild)_/, "").replace(/[_-]/g, " "));
  const table = (head, rows, empty) => (rows.length ? `<table class="lo-table hu-table"><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.join("")}</table>` : `<p class="muted small">${empty}</p>`);

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Counting the game's fights…</p>`;
    try {
      const [state] = await Promise.all([V.load().catch(() => null), load()]);
      names = Object.fromEntries(((state && state.characters) || []).map((c) => [c.id, c.name]));
    } catch (e) {
      if (root) root.innerHTML = `<div class="panel center pad">Couldn't reach the game: ${esc(e.message)}</div>`;
      return;
    }
    if (!root) return;
    root.onclick = onClick;
    root.onchange = onChange;
    draw();
  }
  function unmount() { root = null; }
  const load = async () => { data = await V.api("/api/moderation/hero-usage?days=" + days); };

  const inPick = (x) => (!mode || x.mode === mode) && (!key || x.key === key);
  const sum = (list, f) => list.reduce((a, x) => a + Number(f(x) || 0), 0);

  // The fights picked (a mode, a boss in it, or everything) and every hero's share of them.
  function picked() {
    const modes = (data && data.modes) || [], heroes = (data && data.heroes) || [];
    const m = modes.filter(inPick);
    const fights = { fights: sum(m, (x) => x.fights), wins: sum(m, (x) => x.wins), heroes: sum(m, (x) => x.heroes), turns: sum(m, (x) => x.turns) };
    const by = {};
    heroes.filter(inPick).forEach((x) => {
      const h = by[x.hero] || (by[x.hero] = { hero: x.hero, fights: 0, wins: 0, stars: 0, levels: 0, damage: 0, healing: 0, modes: {} });
      for (const k of ["fights", "wins", "stars", "levels", "damage", "healing"]) h[k] += Number(x[k] || 0);
      h.modes[x.mode] = (h.modes[x.mode] || 0) + x.fights;
    });
    const list = Object.values(by);
    const rate = (h) => h.wins / h.fights, without = (h) => (fights.fights - h.fights ? (fights.wins - h.wins) / (fights.fights - h.fights) : 0);
    const order = {
      fights: (a, b) => b.fights - a.fights,
      wins: (a, b) => rate(b) - rate(a) || b.fights - a.fights,
      lift: (a, b) => (rate(b) - without(b)) - (rate(a) - without(a)) || b.fights - a.fights,
      owners: (a, b) => ownersOf(b.hero) - ownersOf(a.hero),
      damage: (a, b) => b.damage / b.fights - a.damage / a.fights,
      name: (a, b) => heroName(a.hero).localeCompare(heroName(b.hero)),
    };
    list.sort(order[sort] || order.fights);
    return { fights, list };
  }
  const ownersOf = (id) => Number(((data && data.owned) || {})[id] || 0);

  function draw() {
    if (!root) return;
    const modes = (data && data.modes) || [];
    const perMode = {};
    modes.forEach((x) => { const m = perMode[x.mode] || (perMode[x.mode] = { fights: 0, wins: 0 }); m.fights += x.fights; m.wins += x.wins; });
    const keys = mode ? modes.filter((x) => x.mode === mode && x.key).sort((a, b) => b.fights - a.fights) : [];
    const daily = (data && data.daily) || [];
    const perDay = {};
    daily.forEach((x) => { perDay[x.day] = (perDay[x.day] || 0) + x.fights; });
    const dayList = Object.entries(perDay).sort((a, b) => a[0].localeCompare(b[0]));
    const dayTop = Math.max(1, ...dayList.map((x) => x[1]));
    const total = Object.values(perMode).reduce((a, m) => a + m.fights, 0);

    root.innerHTML = `<div class="md">
      <div class="ab-bar"><span class="crumbs"><h1>Hero usage</h1></span><span class="spacer"></span>
        <select id="hudays" aria-label="Days">${[1, 7, 30, 90, 180].map((n) => `<option value="${n}"${n === days ? " selected" : ""}>last ${n === 1 ? "day" : n + " days"}</option>`).join("")}</select>
        <span class="count">AH Summoners · ${num(total)} fights · ${num(data && data.players)} players with heroes · test accounts left out</span></div>
      <div class="panel lo-panel">
        <div class="hu-modes">
          <button class="chip hu-mode${!mode ? " on" : ""}" data-mode="">Every mode <span class="muted small">${num(total)}</span></button>
          ${Object.entries(perMode).sort((a, b) => b[1].fights - a[1].fights).map(([m, x]) => `<button class="chip hu-mode${m === mode ? " on" : ""}" data-mode="${esc(m)}">${esc(modeName(m))} <span class="muted small">${num(x.fights)} · ${pct(x.wins, x.fights)} won</span></button>`).join("")}
        </div>
        ${keys.length ? `<div class="hu-modes hu-keys">
          <button class="chip hu-key${!key ? " on" : ""}" data-key="">All ${esc(modeName(mode).toLowerCase())}</button>
          ${keys.map((x) => `<button class="chip hu-key${x.key === key ? " on" : ""}" data-key="${esc(x.key)}">${esc(keyName(mode, x.key))} <span class="muted small">${num(x.fights)} · ${pct(x.wins, x.fights)} won</span></button>`).join("")}
        </div>` : ""}
        ${dayList.length > 1 && !mode ? `<div class="lo-bars" title="fights a day">${dayList.map(([d, n]) => `<div class="lo-bar" title="${esc(d)}: ${num(n)} fights"><i style="height:${Math.round((100 * n) / dayTop)}%"></i></div>`).join("")}</div>` : ""}
      </div>
      <div class="panel lo-panel">${flagsPanel()}</div>
      <div class="md-cols">
        <div>
          <div class="panel lo-panel">${heroesPanel()}</div>
          <div class="panel lo-panel">${stagesPanel()}</div>
          <div class="panel lo-panel">${unusedPanel()}</div>
        </div>
        <aside class="md-side">
          <div class="panel lo-panel">${pairsPanel()}</div>
          ${!mode || mode === "pvp" ? `<div class="panel lo-panel">${defensePanel()}</div>` : ""}
          ${!mode || ["loot", "elemental", "dungeon"].includes(mode) ? `<div class="panel lo-panel">${factPanel("pact", "Pacts", (v) => PACTS[v] || v, "Pacts apply to loot, elemental and dungeon fights.")}</div>` : ""}
          <div class="panel lo-panel">${factPanel("element", "Team element", (v) => v.charAt(0).toUpperCase() + v.slice(1), "The element most of the team shares.")}</div>
        </aside>
      </div></div>`;
  }

  // Balance flags for the fights picked: heroes that win far more (or less) than the fights without them, heroes in over
  // half of all teams, and heroes many players own but almost nobody fields. Thresholds keep small samples out.
  const FLAG = { lift: 0.10, minFights: 30, everywhere: 0.5, everywhereFights: 50, shelfOwned: 0.25, shelfPicked: 0.02, shelfFights: 50 };
  function flagsPanel() {
    const { fights, list } = picked();
    const players = Number((data && data.players) || 0), owned = (data && data.owned) || {};
    const carries = [], dead = [], everywhere = [], shelf = [];
    list.forEach((h) => {
      const rest = fights.fights - h.fights;
      if (h.fights >= FLAG.minFights && rest >= FLAG.minFights) {
        const lift = h.wins / h.fights - (fights.wins - h.wins) / rest;
        if (lift >= FLAG.lift) carries.push({ h, lift });
        else if (lift <= -FLAG.lift) dead.push({ h, lift });
      }
      if (fights.fights >= FLAG.everywhereFights && h.fights / fights.fights > FLAG.everywhere) everywhere.push(h);
    });
    if (players && fights.fights >= FLAG.shelfFights) {
      const fielded = Object.fromEntries(list.map((h) => [h.hero, h.fights]));
      Object.entries(owned).forEach(([hero, n]) => {
        const own = n / players, pick = (fielded[hero] || 0) / fights.fights;
        if (own >= FLAG.shelfOwned && pick < FLAG.shelfPicked) shelf.push({ hero, own, pick });
      });
    }
    carries.sort((a, b) => b.lift - a.lift); dead.sort((a, b) => a.lift - b.lift);
    everywhere.sort((a, b) => b.fights - a.fights); shelf.sort((a, b) => b.own - a.own);
    const pts = (x) => (x > 0 ? "+" : "") + Math.round(100 * x) + " pts";
    const group = (title, note, cls, items) => items.length ? `<div class="hu-flag ${cls}"><b>${title}</b> <span class="muted small">${note}</span>
        <div class="hu-modes">${items.join("")}</div></div>` : "";
    const chip = (id, detail) => `<span class="chip">${esc(heroName(id))} <span class="muted small">${detail}</span></span>`;
    const body = group("Carrying", `wins ${Math.round(FLAG.lift * 100)}+ points more than the fights without them (${FLAG.minFights}+ fights)`, "hu-up",
        carries.map((x) => chip(x.h.hero, `${pts(x.lift)} · ${pct(x.h.wins, x.h.fights)} of ${num(x.h.fights)}`)))
      + group("Dead weight", `wins ${Math.round(FLAG.lift * 100)}+ points less than the fights without them`, "hu-down",
        dead.map((x) => chip(x.h.hero, `${pts(x.lift)} · ${pct(x.h.wins, x.h.fights)} of ${num(x.h.fights)}`)))
      + group("Everywhere", `in over half of all teams (${FLAG.everywhereFights}+ fights)`, "",
        everywhere.map((h) => chip(h.hero, `in ${pct(h.fights, fights.fights)}`)))
      + shelfGroup(shelf);
    return `<h2>Balance flags <span class="muted small">${esc(mode ? modeName(mode) + (key ? " · " + keyName(mode, key) : "") : "every mode")}, the days picked</span></h2>
      ${body || `<p class="muted small">Nothing stands out${fights.fights < FLAG.everywhereFights ? ` yet: flags need at least ${FLAG.minFights}–${FLAG.everywhereFights} fights, and these days have ${num(fights.fights)}` : ""}.</p>`}`;
  }

  // On the shelf: owned widely, hardly fielded. Often most of the roster, so it's grouped by how many players own the
  // hero (the exact share when a group shares one, else a band of ten points), names only, alphabetical; a hero fielded
  // at all carries its pick rate. Past a couple of dozen names the groups fold away behind a count.
  function shelfGroup(shelf) {
    if (!shelf.length) return "";
    const bands = {};
    shelf.forEach((x) => {
      const b = x.own >= 0.9995 ? 100 : Math.floor(x.own * 10) * 10;
      (bands[b] || (bands[b] = [])).push(x);
    });
    const rows = Object.entries(bands).sort((a, b) => b[0] - a[0]).map(([b, list]) => {
      b = Number(b);
      const same = list.every((x) => Math.abs(x.own - list[0].own) < 1e-9);
      const label = b === 100 ? "everyone" : same ? pct(list[0].own, 1) : `${b}–${b + 9}%`;
      list.sort((p, q) => heroName(p.hero).localeCompare(heroName(q.hero)));
      const names = list.map((x) => `<span class="hu-name${x.pick > 0 ? " picked" : ""}"${x.pick > 0 ? ` title="in ${pct(x.pick, 1)} of teams"` : ""}>${esc(heroName(x.hero))}${x.pick > 0 ? ` <small>${pct(x.pick, 1)}</small>` : ""}</span>`).join("");
      return `<div class="hu-shelf-row"><div class="hu-shelf-own"><b>${label}</b><span class="muted small">${list.length} hero${list.length === 1 ? "" : "es"}</span></div><div class="hu-names">${names}</div></div>`;
    }).join("");
    const head = `<b>On the shelf</b> <span class="muted small">${shelf.length} hero${shelf.length === 1 ? "" : "es"} owned by ${Math.round(FLAG.shelfOwned * 100)}%+ of players, in under ${Math.round(FLAG.shelfPicked * 100)}% of teams; grouped by owners, a % beside a name is how often it's fielded</span>`;
    return shelf.length > 24
      ? `<details class="hu-flag hu-shelf"><summary>${head}</summary>${rows}</details>`
      : `<div class="hu-flag hu-shelf">${head}${rows}</div>`;
  }

  // 1, 2, 5, 9: every hero's fights, pick rate, win rate with and without them, owners, stars and level, damage, healing.
  function heroesPanel() {
    const { fights, list } = picked();
    const top = Math.max(1, ...list.map((h) => h.fights));
    const players = Number((data && data.players) || 0);
    const sortBtn = (k, label, title) => `<button class="link${sort === k ? " on" : ""}" data-sort="${k}"${title ? ` title="${esc(title)}"` : ""}>${label}</button>`;
    return `<h2>${esc(mode ? modeName(mode) + (key ? " · " + keyName(mode, key) : "") : "Every mode")}
        <span class="muted small">${num(fights.fights)} fights · ${pct(fights.wins, fights.fights)} won${fights.fights ? ` · ${avg(fights.heroes, fights.fights)} heroes a team` : ""}${fights.wins ? ` · ${avg(fights.turns, fights.wins, 0)} turns to win` : ""}</span></h2>
      ${table([sortBtn("name", "Hero"), sortBtn("fights", "Fights"), `<span title="of the fights picked, how many this hero fought in">Picked</span>`, sortBtn("wins", "Won"),
        sortBtn("lift", "Without", "the win rate of the other fights picked: well under Won means the hero carries"), sortBtn("owners", "Owners", "players who own the hero now"),
        `<span title="average stars and level when fielded">★ · lv</span>`, sortBtn("damage", "Dmg", "damage a fight (a summon's counts for its caster)"), `<span title="healing a fight">Heal</span>`, mode ? "" : "Mostly in"],
        list.map((h) => {
          const most = Object.entries(h.modes).sort((a, b) => b[1] - a[1])[0];
          const rest = fights.fights - h.fights, without = rest ? (fights.wins - h.wins) / rest : null, own = ownersOf(h.hero);
          const lift = without === null ? "" : h.wins / h.fights - without > 0.05 ? " hu-up" : h.wins / h.fights - without < -0.05 ? " hu-down" : "";
          return `<tr><td><b>${esc(heroName(h.hero))}</b>${names[h.hero] ? "" : ` <span class="muted small">not in the Vault</span>`}</td>
            <td><span class="hu-bar"><i style="width:${Math.round((100 * h.fights) / top)}%"></i></span> ${num(h.fights)}</td>
            <td>${pct(h.fights, fights.fights)}</td><td class="${lift.trim()}">${pct(h.wins, h.fights)}</td><td class="muted">${without === null ? "–" : pct(fights.wins - h.wins, rest)}</td>
            <td>${players ? pct(own, players) : num(own)}</td><td>${h.stars ? avg(h.stars, h.fights) + "★ · " + avg(h.levels, h.fights, 0) : "–"}</td>
            <td>${h.damage ? short(h.damage / h.fights) : "–"}</td><td>${h.healing ? short(h.healing / h.fights) : "–"}</td>
            ${mode ? "" : `<td class="muted small">${most ? esc(modeName(most[0])) + " " + pct(most[1], h.fights) : ""}</td>`}</tr>`;
        }), "No fights here in these days. The game server counts fights from 5 December 2026 on; stars, level, damage and healing from the next server deploy.")}
      <p class="muted small">Green Won: the team wins clearly more with the hero than without it; red: clearly less.</p>`;
  }

  // 6 and 7: a ladder's stages: fights, wins and turns to win at each, and how many players' best stops there now.
  function stagesPanel() {
    if (!LADDERS.includes(mode)) return `<h2>Stages</h2><p class="muted small">Pick the Endless Tower, or a boss, dungeon or trial, to see each stage: fights, win rate, turns to win, and how many players' best stops there.</p>`;
    if (mode !== "tower" && !key) return `<h2>Stages</h2><p class="muted small">Pick a ${mode === "dungeon" ? "dungeon" : mode === "trial" ? "trial" : "boss"} above to see its stages.</p>`;
    const tower = mode === "tower", band = (n) => (tower ? Math.floor((n - 1) / 10) * 10 + 1 : n);
    const rows = {};
    const row = (s) => rows[s] || (rows[s] = { stage: s, fights: 0, wins: 0, turns: 0, stuck: 0 });
    ((data && data.facets) || []).filter((f) => f.facet === "stage" && f.mode === mode && (tower || f.key === key)).forEach((f) => {
      const r = row(band(Number(f.value))); r.fights += f.fights; r.wins += f.wins; r.turns += Number(f.turns || 0);
    });
    ((data && data.stuck) || []).filter((s) => s.key === (tower ? "tower" : key)).forEach((s) => { row(band(Number(s.best))).stuck += s.players; });
    const list = Object.values(rows).sort((a, b) => a.stage - b.stage);
    const stuckTop = Math.max(1, ...list.map((r) => r.stuck));
    return `<h2>${tower ? "Floors" : "Stages"} <span class="muted small">${tower ? "in tens; " : ""}best now: every player's highest clear, read from the saves</span></h2>
      ${table([tower ? "Floors" : "Stage", "Fights", "Won", "Turns to win", "Best stops here"], list.map((r) => `<tr>
        <td>${tower ? `${r.stage}–${r.stage + 9}` : r.stage}${!tower && r.stage >= 81 ? ` <span class="chip">Aspect</span>` : !tower && r.stage >= 51 ? ` <span class="chip">Ancient</span>` : ""}</td>
        <td>${num(r.fights)}</td><td>${pct(r.wins, r.fights)}</td><td>${r.wins ? avg(r.turns, r.wins, 0) : "–"}</td>
        <td><span class="hu-bar"><i style="width:${Math.round((100 * r.stuck) / stuckTop)}%"></i></span> ${num(r.stuck)}</td></tr>`), "Nothing yet.")}`;
  }

  // 1: heroes many players own but few field.
  function unusedPanel() {
    const players = Number((data && data.players) || 0), owned = (data && data.owned) || {};
    const { fights, list } = picked();
    const fielded = Object.fromEntries(list.map((h) => [h.hero, h.fights]));
    const rows = Object.entries(owned).map(([hero, n]) => ({ hero, own: n / Math.max(1, players), pick: fights.fights ? (fielded[hero] || 0) / fights.fights : 0 }))
      .filter((x) => x.own >= 0.1).sort((a, b) => (b.own - b.pick) - (a.own - a.pick)).slice(0, 15);
    return `<h2>Owned, not fielded <span class="muted small">heroes at least 1 in 10 players own, least picked for what they're owned${mode ? " here" : ""}</span></h2>
      ${table(["Hero", "Owners", "Picked"], rows.map((x) => `<tr><td><b>${esc(heroName(x.hero))}</b></td><td>${pct(x.own, 1)}</td><td>${pct(x.pick, 1)}</td></tr>`), "No saves yet.")}`;
  }

  // 3: the pairs fielded together most in the mode.
  function pairsPanel() {
    const by = {};
    ((data && data.pairs) || []).filter((p) => !mode || p.mode === mode).forEach((p) => {
      const k = p.a + "|" + p.b, x = by[k] || (by[k] = { a: p.a, b: p.b, fights: 0, wins: 0 }); x.fights += p.fights; x.wins += p.wins;
    });
    const list = Object.values(by).sort((a, b) => b.fights - a.fights).slice(0, 20);
    return `<h2>Pairs <span class="muted small">fielded together${mode ? ", in " + esc(modeName(mode).toLowerCase()) : ""}${key ? " (every " + esc(mode === "dungeon" ? "dungeon" : "boss") + ")" : ""}</span></h2>
      ${table(["Heroes", "Fights", "Won"], list.map((p) => `<tr><td>${esc(heroName(p.a))} + ${esc(heroName(p.b))}</td><td>${num(p.fights)}</td><td>${pct(p.wins, p.fights)}</td></tr>`), "No pairs yet: they're counted from the next server deploy.")}`;
  }

  // 4: the heroes on players' arena defenses now, and how often those defenses hold.
  function defensePanel() {
    const list = ((data && data.defense) || []).slice(0, 25);
    const teams = Math.max(1, ...list.map((d) => d.teams));
    return `<h2>Arena defenses <span class="muted small">now; holds and falls this season</span></h2>
      ${table(["Hero", "Teams", "Holds"], list.map((d) => `<tr><td><b>${esc(heroName(d.hero))}</b></td>
        <td><span class="hu-bar"><i style="width:${Math.round((100 * d.teams) / teams)}%"></i></span> ${num(d.teams)}</td>
        <td>${pct(d.holds, Number(d.holds) + Number(d.falls))} <span class="muted small">of ${num(Number(d.holds) + Number(d.falls))}</span></td></tr>`), "Nobody has set a defense yet.")}`;
  }

  // 8 and 10: fights by pact, and by the team's main element (the trials' attempts are on their chip above).
  function factPanel(facet, title, label, note) {
    const by = {};
    ((data && data.facets) || []).filter((f) => f.facet === facet && (!mode || f.mode === mode)).forEach((f) => {
      const x = by[f.value] || (by[f.value] = { value: f.value, fights: 0, wins: 0, turns: 0 }); x.fights += f.fights; x.wins += f.wins; x.turns += Number(f.turns || 0);
    });
    const list = Object.values(by).sort((a, b) => b.fights - a.fights);
    return `<h2>${title} <span class="muted small">${esc(note)}</span></h2>
      ${table([title === "Pacts" ? "Pact" : "Element", "Fights", "Won", "Turns to win"], list.map((x) => `<tr><td>${esc(label(x.value))}</td><td>${num(x.fights)}</td><td>${pct(x.wins, x.fights)}</td><td>${x.wins ? avg(x.turns, x.wins, 0) : "–"}</td></tr>`), "Counted from the next server deploy.")}`;
  }

  function onClick(e) {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.mode !== undefined) { mode = b.dataset.mode; key = ""; draw(); }
    else if (b.dataset.key !== undefined) { key = b.dataset.key; draw(); }
    else if (b.dataset.sort) { sort = b.dataset.sort; draw(); }
  }

  async function onChange(e) {
    if (e.target.id !== "hudays") return;
    days = Number(e.target.value) || 7;
    try { await load(); draw(); } catch (err) { V.toast(err.message, true); }
  }

  window.HeroUsage = { mount, unmount };
})();
