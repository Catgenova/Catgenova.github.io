// AH Vault hero usage for AH Summoners: how often each hero fights, and wins, in each mode of the game (the Endless
// Tower, every loot and elemental boss, dungeons, the campaign, trials, ranked arena, the raid, the guild boss…), over
// the last days. The game server counts every fight it runs (private.hero_usage, private.mode_fights: counts only, no
// players, test accounts left out); the Worker reads them through the game's `moderation` function (hero-usage).
(function () {
  "use strict";
  const MODES = {
    tower: "Endless Tower", loot: "Loot bosses", elemental: "Elemental bosses", dungeon: "Dungeons", campaign: "Campaign",
    trial: "Element Trials", pvp: "Ranked arena (PvP)", raid: "Raid", guildboss: "Guild boss", rift: "World Rift",
    story: "Hero stories", festival: "Festival", event: "Limited event",
  };
  let V, root = null, data = null, days = 7, mode = "", key = "", sort = "fights", names = {};

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const num = (n) => Number(n || 0).toLocaleString();
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 + "%" : "–");
  const modeName = (m) => MODES[m] || m;
  const heroName = (id) => names[id] || id;
  // Boss and dungeon keys are the game's ids (loot_dragon…); a story's key is a hero.
  const keyName = (m, k) => (!k ? "" : m === "story" ? heroName(k) : k.replace(/^(loot|elemental|dungeon|trial|raid|guild)_/, "").replace(/[_-]/g, " "));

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

  // The fights picked (a mode, a boss in it, or everything) and every hero's share of them.
  function picked() {
    const modes = (data && data.modes) || [], heroes = (data && data.heroes) || [];
    const inPick = (x) => (!mode || x.mode === mode) && (!key || x.key === key);
    const fights = modes.filter(inPick).reduce((a, x) => ({ fights: a.fights + x.fights, wins: a.wins + x.wins, heroes: a.heroes + x.heroes }), { fights: 0, wins: 0, heroes: 0 });
    const by = {};
    heroes.filter(inPick).forEach((x) => {
      const h = by[x.hero] || (by[x.hero] = { hero: x.hero, fights: 0, wins: 0, modes: {} });
      h.fights += x.fights; h.wins += x.wins; h.modes[x.mode] = (h.modes[x.mode] || 0) + x.fights;
    });
    const list = Object.values(by);
    const order = { fights: (a, b) => b.fights - a.fights, wins: (a, b) => b.wins / b.fights - a.wins / a.fights || b.fights - a.fights, name: (a, b) => heroName(a.hero).localeCompare(heroName(b.hero)) };
    list.sort(order[sort] || order.fights);
    return { fights, list };
  }

  function draw() {
    if (!root) return;
    const modes = (data && data.modes) || [];
    const perMode = {};
    modes.forEach((x) => { const m = perMode[x.mode] || (perMode[x.mode] = { fights: 0, wins: 0 }); m.fights += x.fights; m.wins += x.wins; });
    const keys = mode ? modes.filter((x) => x.mode === mode && x.key).sort((a, b) => b.fights - a.fights) : [];
    const { fights, list } = picked();
    const top = Math.max(1, ...list.map((h) => h.fights));
    const daily = (data && data.daily) || [];
    const perDay = {};
    daily.forEach((x) => { perDay[x.day] = (perDay[x.day] || 0) + x.fights; });
    const dayList = Object.entries(perDay).sort((a, b) => a[0].localeCompare(b[0]));
    const dayTop = Math.max(1, ...dayList.map((x) => x[1]));
    const total = Object.values(perMode).reduce((a, m) => a + m.fights, 0);

    root.innerHTML = `<div class="md">
      <div class="ab-bar"><span class="crumbs"><h1>Hero usage</h1></span><span class="spacer"></span>
        <select id="hudays" aria-label="Days">${[1, 7, 30, 90, 180].map((n) => `<option value="${n}"${n === days ? " selected" : ""}>last ${n === 1 ? "day" : n + " days"}</option>`).join("")}</select>
        <span class="count">AH Summoners · ${num(total)} fights · test accounts left out</span></div>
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
      <div class="panel lo-panel">
        <h2>${esc(mode ? modeName(mode) + (key ? " · " + keyName(mode, key) : "") : "Every mode")}
          <span class="muted small">${num(fights.fights)} fights · ${pct(fights.wins, fights.fights)} won${fights.fights ? ` · ${Math.round((10 * fights.heroes) / fights.fights) / 10} heroes a team` : ""}</span></h2>
        ${list.length ? `<table class="lo-table hu-table">
          <tr><th><button class="link" data-sort="name">Hero</button></th><th><button class="link" data-sort="fights">Fights</button></th>
            <th title="of the fights picked, how many this hero fought in">Picked</th><th><button class="link" data-sort="wins">Won</button></th>${mode ? "" : "<th>Mostly in</th>"}</tr>
          ${list.map((h) => {
            const most = Object.entries(h.modes).sort((a, b) => b[1] - a[1])[0];
            return `<tr><td><b>${esc(heroName(h.hero))}</b>${names[h.hero] ? "" : ` <span class="muted small">not in the Vault</span>`}</td>
              <td><span class="hu-bar"><i style="width:${Math.round((100 * h.fights) / top)}%"></i></span> ${num(h.fights)}</td>
              <td>${pct(h.fights, fights.fights)}</td><td>${pct(h.wins, h.fights)}</td>
              ${mode ? "" : `<td class="muted small">${most ? esc(modeName(most[0])) + " " + pct(most[1], h.fights) : ""}</td>`}</tr>`;
          }).join("")}</table>` : `<p class="muted">No fights here in these days. The game server counts fights from 5 December 2026 on.</p>`}
      </div></div>`;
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
