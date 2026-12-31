// AH Vault live ops for AH Summoners: the switches that act on the running game (maintenance, which covers every
// phone's game with a message until it's off; an announcement shown once on each phone's main menu; chat slow mode),
// players' files (looked up by username, in-game name or id: their servers, arena, the save's numbers and its saved
// copies, any of which can be put back), mail with gifts to one player or everyone (delivered at their next login,
// once), and metrics (players a day, new accounts, what they did, retention; counts only).
// The Worker reaches the game through its `moderation` function (worker.js, moderationRoute); every change is
// written to the Sitelog and the game's own audit log. Never an email address: the game's side doesn't return them.
(function () {
  "use strict";
  const REWARDS = [["diamonds", "Diamonds", 5000], ["scrollsCommon", "Common scrolls", 50], ["scrollsRare", "Rare scrolls", 30],
    ["scrollsTemporal", "Temporal scrolls", 10], ["energy", "Energy", 1000], ["potions", "Energy potions", 20],
    ["whetstones", "Whetstones", 100000], ["arcana", "Arcana", 100000], ["souls", "Unbound souls", 100]];
  const ELEMENTS = ["fire", "water", "wind", "light", "dark"], SIZES = ["small", "medium", "large"];
  let V, root = null, live = null, metrics = null, days = 30, mail = [], found = [], player = null, to = null;

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const num = (n) => Number(n || 0).toLocaleString();
  const pct = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "–");

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the game's live ops…</p>`;
    try { await Promise.all([loadLive(), loadMetrics(), loadMail()]); } catch (e) {
      if (root) root.innerHTML = `<div class="panel center pad">Couldn't reach the game: ${esc(e.message)}</div>`;
      return;
    }
    shell();
    draw();
  }
  function unmount() { root = null; }

  const loadLive = async () => { live = await V.api("/api/moderation/live"); };
  const loadMetrics = async () => { metrics = await V.api("/api/moderation/metrics?days=" + days); };
  const loadMail = async () => { mail = (await V.api("/api/moderation/mail")) || []; };

  function shell() {
    root.innerHTML = `<div class="md">
      <div class="ab-bar"><span class="crumbs"><h1>Live ops</h1></span><span class="spacer"></span>
        <span class="count">AH Summoners · changes reach phones within a minute</span></div>
      <div class="md-cols">
        <div>
          <div class="panel lo-panel" id="lolive"></div>
          <div class="panel lo-panel" id="lometrics"></div>
          <div class="panel lo-panel" id="loact"></div>
        </div>
        <aside class="md-side">
          <div class="panel lo-panel" id="loplayers"></div>
          <div class="panel lo-panel" id="lomail"></div>
        </aside>
      </div></div>`;
    root.onclick = onAction;
  }

  function draw() {
    if (!root) return;
    drawLive(); drawMetrics(); drawAct(); drawPlayers(); drawMail();
  }

  function drawLive() {
    const l = live || {};
    root.querySelector("#lolive").innerHTML = `<h2>The game now <span class="muted small">version ${esc(l.version)}</span></h2>
      <label class="md-check"><input type="checkbox" id="lomaint"${l.maintenance ? " checked" : ""}> <b>Maintenance</b>: every phone's game is covered with this message, and nothing can be played until it's off</label>
      <textarea id="lomaintmsg" rows="2" maxlength="300" placeholder="We're updating the game. Back in about 30 minutes.">${esc(l.maintenance || "")}</textarea>
      <label for="loann"><b>Announcement</b> <span class="muted small">shown once on each phone's main menu; a new text shows again; empty: none</span></label>
      <textarea id="loann" rows="2" maxlength="500" placeholder="The Winter Festival starts Friday!">${esc(l.announcement || "")}</textarea>
      <label for="loslow"><b>Chat slow mode</b> <span class="muted small">global chat only</span></label>
      <select id="loslow">${[0, 5, 10, 30, 60, 120, 300].map((s) => `<option value="${s}"${s === Number(l.chat_slow_seconds) ? " selected" : ""}>${s ? `one message every ${s} s` : "off"}</option>`).join("")}</select>
      <div class="lo-row"><button class="primary" data-act="live">Save</button>
        ${l.maintenance ? `<span class="md-muted">maintenance is on</span>` : ""}</div>`;
  }

  function drawMetrics() {
    const m = metrics || {}, d = m.days || [], r = (m.retention || []).filter((x) => x.new > 0);
    const top = Math.max(1, ...d.map((x) => x.players));
    const actions = {};
    d.forEach((x) => Object.entries(x.actions || {}).forEach(([k, v]) => { actions[k] = (actions[k] || 0) + v.count; }));
    const ranked = Object.entries(actions).sort((a, b) => b[1] - a[1]).slice(0, 12);
    root.querySelector("#lometrics").innerHTML = `<h2>Players <select id="lodays" aria-label="Days">${[7, 30, 90].map((n) => `<option value="${n}"${n === days ? " selected" : ""}>${n} days</option>`).join("")}</select></h2>
      <p><b>${num(m.accounts)}</b> accounts · <b>${num(m.players_7d)}</b> played in the last 7 days · <b>${num(m.players_30d)}</b> in 30
        <span class="muted small">(test accounts left out)</span></p>
      <div class="lo-bars">${d.map((x) => `<div class="lo-bar" title="${esc(x.day)}: ${x.players} player${x.players === 1 ? "" : "s"}, ${x.new} new">
        <i style="height:${Math.round((100 * x.players) / top)}%"></i></div>`).join("")}</div>
      <p class="muted small">${esc(d.length ? d[0].day : "")} to ${esc(d.length ? d[d.length - 1].day : "")} (UTC days): players who did anything that day</p>
      <h3>What they did</h3>
      ${ranked.length ? `<table class="lo-table"><tr><th>Action</th><th>Times</th></tr>${ranked.map(([k, n]) => `<tr><td>${esc(k)}</td><td>${num(n)}</td></tr>`).join("")}</table>` : `<p class="muted">Nothing yet.</p>`}
      <h3>Coming back <span class="muted small">of the accounts made each day, how many played 1, 7 and 30 days later</span></h3>
      ${r.length ? `<table class="lo-table"><tr><th>Made</th><th>New</th><th>Day 1</th><th>Day 7</th><th>Day 30</th></tr>${r.slice().reverse().map((x) => `<tr>
        <td>${esc(x.day)}</td><td>${x.new}</td><td>${x.d1 === null ? "–" : pct(x.d1, x.new)}</td><td>${x.d7 === null ? "–" : pct(x.d7, x.new)}</td>
        <td>${x.d30 === null ? "–" : pct(x.d30, x.new)}</td></tr>`).join("")}</table>` : `<p class="muted">No new accounts in these days.</p>`}`;
  }

  // Act I: each account at the last lesson or story wave it finished (the game's private.act_one_funnel, whose order this is).
  const ACT = { start: "Not past the first fight", "a1.1.1.1": "1.1 The last boat", "a1.1.1.2": "1.1 Hold the bend", "a1.1.2.1": "1.1 The price of passage",
    identity: "1.2 Chose a name", home: "1.2 Home", mail: "1.2 Mail", "a1.2.1.1": "1.2 Intake read",
    roster: "1.3 Met the companions", skills: "1.3 Skills", placeTorra: "1.3 Placed Torra", placeTip: "1.3 Placed Tip", placeSuri: "1.3 Placed Suri", placeKiva: "1.3 Placed Kiva",
    swap: "1.3 Swapped two", formation: "1.3 Saved the formation", "a1.3.1.1": "1.3 Four names read", "a1.3.2.1": "1.3 Qualifying bout, wave 1", "a1.3.2.2": "1.3 Qualifying bout, wave 2",
    journey: "1.4 First Journey claim", bag: "1.4 Bag", missions: "1.4 Missions", "a1.4.1.1": "1.4 The missing eleven read",
    polish: "1.5 Polished the helm", protect: "1.5 Locked it", equip: "1.5 Equipped it", speed: "1.5 Ready for the escort", "a1.5.1.1": "1.5 The escort read", "a1.5.2.1": "1.5 Won the escort",
    claim: "1.6 Claimed the allowance", craft: "1.6 Crafted", wear: "1.6 Wore the crafted piece", shop: "1.6 Bought scrolls", "a1.6.1.1": "1.6 Two receipts read",
    odds: "1.7 Summon odds", summon: "1.7 Summoned", inspect: "1.7 Saved the new team", preset: "1.7 Loaded a preset", "a1.7.1.1": "1.7 Answer the call read",
    "a1.8.1.1": "1.8 The wet stairs", auto: "1.8 Reached the Auto fight", "a1.8.1.2": "1.8 Lower landing", "a1.8.2.1": "1.8 The inner gate", "a1.9.1.1": "1.9 Beat the Rat King",
    loot: "1.10 Loot Bosses", bosses: "1.10 Bosses team", energy: "1.10 Energy", "a1.10.1.1": "1.10 What the house keeps read", "a1.10.2.1": "1.10 First paid bout",
    drop: "1.11 Wore the purse", repeat: "1.11 Repeat", finish: "1.11 Final claim", "a1.11.1.1": "Finished Act I" };
  function drawAct() {
    const a = (metrics || {}).act_one, el = root.querySelector("#loact");
    if (!a) { el.innerHTML = ""; return; }
    const steps = a.steps || [], last = steps.length - 1, playing = Math.max(0, a.accounts - a.skipped);
    let past = playing;
    const rows = steps.map((x, i) => { const reached = past; past -= x.here; return { ...x, i, reached }; }).filter((x) => x.here > 0 && x.i < last);
    el.innerHTML = `<h2>Act I: where players stop</h2>
      <p><b>${num(a.accounts)}</b> accounts started it · <b>${num(a.finished)}</b> finished (${pct(a.finished, playing)}) · <b>${num(a.skipped)}</b> skipped it as returning players</p>
      ${rows.length ? `<table class="lo-table"><tr><th>Last thing finished</th><th>Stopped here</th><th>Of those who got here</th><th>Away 3+ days</th></tr>${rows.map((x) => `<tr>
        <td>${esc(ACT[x.key] || x.key)}</td><td>${num(x.here)}</td><td>${pct(x.here, x.reached)}</td><td>${num(x.quiet)}</td></tr>`).join("")}</table>` : `<p class="muted">Nobody is part-way through.</p>`}
      <p class="muted small">Every account so far, whatever the days above; test accounts left out. Someone still playing counts where they are now, so "away" is the figure to watch.</p>`;
  }

  function drawPlayers() {
    const p = player;
    root.querySelector("#loplayers").innerHTML = `<h2>Players</h2>
      <form id="lofind" class="lo-row"><input id="loq" type="search" placeholder="Username, in-game name or player id" aria-label="Find a player">
        <button type="submit">Find</button></form>
      <div>${found.map((x) => `<button class="link lo-hit" data-act="open" data-user="${esc(x.user_id)}"><b>${esc(x.username || (x.servers && x.servers[0] && x.servers[0].name) || x.user_id.slice(0, 8))}</b>
        <span class="muted small">${esc((x.servers || []).map((s) => `${s.name} (${s.server}, lv ${s.level})`).join(", "))}${x.banned ? " · banned" : ""}</span></button>`).join("")}</div>
      ${p ? playerFile(p) : ""}
      <details class="lo-file"><summary><b>A deletion asked for by email</b> <span class="muted small">the delete-account page's other way</span></summary>
        <p class="muted small">Type the address the request came from. If an account has it, you get a code: reply to that address with the code and ask them to send it back from the same mailbox. When it comes back, type it here and the account is deleted. The address is never shown or kept by the Vault.</p>
        <div class="lo-row"><input id="lodelmail" type="email" placeholder="The address the request came from" autocomplete="off" aria-label="The address the request came from">
          <button data-act="del-start">Look it up</button></div>
        <div id="lodelout">${deletion ? deletionBox() : ""}</div>
      </details>`;
    const q = root.querySelector("#loq");
    if (q && lastQuery) q.value = lastQuery;
  }
  let lastQuery = "";
  let deletion = null, account = null;

  function deletionBox() {
    const d = deletion;
    if (!d.found) return `<p><b>No account has that address.</b> <span class="muted small">Tell them so; there is nothing to delete.</span></p>`;
    return `<div class="md-mute"><div>An account has it: ${d.players.length ? d.players.map((p) => `<b>${esc(p.name)}</b> <span class="muted small">(${esc(p.server)}, lv ${Number(p.level)})</span>`).join(", ") : "no player made yet"}
        <span class="muted small">· made ${esc(when(d.created_at))}</span></div>
      <div>Code to send them: <b class="md-text" style="letter-spacing:.12em">${esc(d.code)}</b> <span class="muted small">good until ${esc(when(d.expires_at))}; five tries</span></div>
      <div class="lo-row"><input id="lodelcode" type="text" maxlength="12" placeholder="The code they sent back" autocomplete="off" aria-label="The code they sent back">
        <button data-act="del-finish">Delete the account</button></div></div>`;
  }

  function accountBox(p, name) {
    const a = account && account.user === p.user_id ? account.result : null;
    return `<h3>The account <span class="muted small">for a player who lost their mailbox or their Google account</span></h3>
      <div class="lo-row"><input id="loaccold" type="email" placeholder="The address they say is on the account" autocomplete="off" aria-label="The address they say is on the account">
        <button data-act="acct-check" data-user="${esc(p.user_id)}">Check</button></div>
      ${a ? `<div class="md-mute"><div>${a.matches ? "<b>Yes</b>: that is this account's address." : "<b>No</b>: that is not this account's address."}
          <span class="muted small">Signs in with ${esc((a.signs_in_with || []).join(" and ") || "nothing")}${a.has_password ? ", has a password" : ", no password"} · ${Number(a.sessions)} session${a.sessions == 1 ? "" : "s"} open · made ${esc(when(a.created_at))}</span></div>
        ${(a.recent || []).length ? `<div class="small muted">Lately: ${a.recent.slice(0, 12).map((e) => `${esc(String(e.action).replace(/_/g, " "))} ${esc(when(e.at))}`).join(" · ")}</div>` : `<div class="small muted">Nothing written down about its sign-ins lately.</div>`}</div>` : ""}
      <div class="lo-row"><input id="loaccnew" type="email" placeholder="The new address to move it to" autocomplete="off" aria-label="The new address">
        <label class="md-check"><input type="checkbox" id="loaccgoogle"> Take its Google sign-in off</label>
        <button data-act="acct-move" data-user="${esc(p.user_id)}" data-name="${esc(name)}">Move the account</button></div>
      <p class="muted small">Moving needs the old address typed above to be the account's. It signs the account out everywhere; the player then taps Forgot your password? with the new address. Be sure who you are talking to: this hands the account over.</p>`;
  }

  function playerFile(p) {
    const s = p.save;
    const name = p.username || (p.servers[0] && p.servers[0].name) || p.user_id.slice(0, 8);
    return `<div class="lo-file">
      <h3>${esc(name)} <span class="muted small">${esc(p.user_id)}</span></h3>
      <div class="muted small">joined ${esc(when(p.created_at))} · last sign-in ${esc(when(p.last_sign_in))} · ${esc(p.provider || "")} · ${p.devices} phone${p.devices === 1 ? "" : "s"}
        ${p.ban ? ` · <b>banned</b> ${p.ban.until ? "until " + esc(when(p.ban.until)) : "for good"}` : ""}${p.mute ? ` · <b>muted</b> ${p.mute.until ? "until " + esc(when(p.mute.until)) : "for good"}` : ""}</div>
      ${p.servers.map((x) => `<div><span class="chip">${esc(x.server)}</span> <b>${esc(x.name)}</b> lv ${x.level}${x.guild ? " · ⚑ " + esc(x.guild) : ""}
        ${x.arena ? ` · arena ${x.arena.rating} (${x.arena.wins}–${x.arena.losses})` : ""} <span class="muted small">seen ${esc(when(x.seen))}</span></div>`).join("")}
      ${s ? `<div class="lo-save">${saveLine(s)} <span class="muted small">· save v${s.version}, ${esc(when(s.updated_at))}</span></div>` : `<p class="muted">No save yet.</p>`}
      <div class="lo-row"><button data-act="mailto" data-user="${esc(p.user_id)}" data-name="${esc(name)}">Send a letter</button></div>
      ${accountBox(p, name)}
      <h3>Saved copies <span class="muted small">one every 30 minutes of play, 14 days</span></h3>
      ${p.history.length ? p.history.map((h) => `<div class="md-mute"><div><b>${esc(when(h.at))}</b> <span class="muted small">v${h.version}${h.reason !== "auto" ? " · " + esc(h.reason) : ""}</span></div>
        <div class="small">${saveLine(h)}</div>
        <button data-act="restore" data-user="${esc(p.user_id)}" data-copy="${h.id}" data-at="${esc(when(h.at))}" data-name="${esc(name)}">Put this copy back</button></div>`).join("")
        : `<p class="muted">None yet.</p>`}
      ${p.mail.length ? `<h3>Letters</h3>${p.mail.map((m) => `<div class="small">${esc(when(m.at))} · ${esc(m.title)}</div>`).join("")}` : ""}
      ${p.flags.length || p.reports.length ? `<h3>Flags and reports</h3>${p.flags.map((f) => `<div class="small"><span class="chip">flag</span> ${esc(f.day)} ${esc(f.kind)}</div>`).join("")}
        ${p.reports.map((r) => `<div class="small"><span class="chip">report</span> ${esc(when(r.at))} ${esc(r.body)}</div>`).join("")}` : ""}
      ${p.audit.length ? `<h3>The team's actions</h3>${p.audit.map((a) => `<div class="small">${esc(when(a.at))} · ${esc(a.action.replace(/^mod:/, ""))} · ${esc(a.detail && a.detail.by)}</div>`).join("")}` : ""}
    </div>`;
  }

  const saveLine = (s) => `💎 ${num(s.diamonds)} · ⚡ ${num(s.energy)} · scrolls ${s.scrolls.common}/${s.scrolls.rare}/${s.scrolls.temporal}
    · ${s.heroes} heroes · ${num(s.summons)} summons · ${s.campaign} stages · tower ${s.tower} · ${num(s.xp)} XP${s.mail ? ` · ${s.mail} unopened letter${s.mail === 1 ? "" : "s"}` : ""}`;

  function drawMail() {
    root.querySelector("#lomail").innerHTML = `<h2>Mail</h2>
      <div class="lo-row"><b>To</b> ${to ? `<span class="chip">${esc(to.name)}</span> <button class="link" data-act="toall">everyone instead</button>` : `<span class="chip">everyone</span> <span class="muted small">(or open a player and Send a letter)</span>`}</div>
      <input id="lotitle" maxlength="60" placeholder="Title (60 characters)">
      <textarea id="lobody" rows="3" maxlength="1000" placeholder="The letter"></textarea>
      <details><summary>Gift <span class="muted small">optional; capped per letter</span></summary>
        <div class="lo-gift">${REWARDS.map(([k, n, max]) => `<label>${n}<input type="number" min="0" max="${max}" step="1" data-gift="${k}" placeholder="0"></label>`).join("")}
          <label>Element <select id="loel">${ELEMENTS.map((e) => SIZES.map((s) => `<option value="${e}:${s}">${s} ${e}</option>`).join("")).join("")}</select></label>
          <label>How many <input type="number" min="0" max="50" step="1" id="loeln" placeholder="0"></label>
          <label class="lo-wide">Heroes <input id="loheroes" placeholder="hero ids, comma separated (at most 3)"></label></div></details>
      <div class="lo-row"><label>Waits <select id="lodaysmail">${[1, 3, 7, 14, 30].map((n) => `<option value="${n}"${n === 14 ? " selected" : ""}>${n} day${n === 1 ? "" : "s"}</option>`).join("")}</select></label>
        ${to ? "" : `<label class="md-check"><input type="checkbox" id="lonew"> also accounts made after it's sent</label>`}</div>
      <div class="lo-row"><button class="primary" data-act="send">Send</button></div>
      <h3>Sent</h3>
      ${mail.length ? mail.map((m) => `<div class="md-mute"><div><b>${esc(m.title)}</b> <span class="muted small">to ${esc(m.user_id ? m.username || m.user_id.slice(0, 8) : "everyone")} · ${esc(when(m.created_at))} by ${esc(m.sent_by)}</span></div>
        <div class="small">${esc(m.body)}</div>
        <div class="muted small">${giftText(m.gift)} · delivered to ${m.delivered} · ${m.cancelled_at ? "stopped " + esc(when(m.cancelled_at)) : new Date(m.ends_at) < new Date() ? "ended" : "until " + esc(when(m.ends_at))}</div>
        ${!m.cancelled_at && new Date(m.ends_at) > new Date() ? `<button data-act="stop" data-id="${m.id}" data-title="${esc(m.title)}">Stop</button>` : ""}</div>`).join("")
        : `<p class="muted">No letters yet.</p>`}`;
  }

  function giftText(g) {
    const parts = [];
    Object.entries((g && g.reward) || {}).forEach(([k, v]) => { if (v) parts.push(`${num(v)} ${(REWARDS.find((r) => r[0] === k) || [k, k])[1].toLowerCase()}`); });
    Object.entries((g && g.elements) || {}).forEach(([k, v]) => parts.push(`${v} ${k.split(":")[1]} ${k.split(":")[0]}`));
    ((g && g.heroes) || []).forEach((h) => parts.push(h));
    return esc(parts.join(", ") || "no gift");
  }

  function readGift() {
    const reward = {};
    root.querySelectorAll("[data-gift]").forEach((i) => { const v = Number(i.value); if (v > 0) reward[i.dataset.gift] = Math.floor(v); });
    const gift = {};
    if (Object.keys(reward).length) gift.reward = reward;
    const n = Number(root.querySelector("#loeln").value);
    if (n > 0) gift.elements = { [root.querySelector("#loel").value]: Math.floor(n) };
    const heroes = root.querySelector("#loheroes").value.split(",").map((s) => s.trim()).filter(Boolean);
    if (heroes.length) gift.heroes = heroes;
    return gift;
  }

  async function onAction(e) {
    if (e.target.id === "lodays") return;
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    e.preventDefault();
    const { act, user, name, copy, at, id, title } = b.dataset;
    try {
      if (act === "live") {
        const maintenance = root.querySelector("#lomaint").checked ? root.querySelector("#lomaintmsg").value.trim() : "";
        if (root.querySelector("#lomaint").checked && !maintenance) return V.toast("Write the message players see during maintenance.", true);
        if (maintenance && !live.maintenance && !(await V.confirmBox({ title: "Start maintenance?", ok: "Start", danger: true,
          body: `Every player's game is covered with your message within a minute, and nothing can be played until you turn it off.<br><br><i>${esc(maintenance)}</i>` }))) return;
        live = await V.api("/api/moderation/live", { method: "POST", json: {
          maintenance, announcement: root.querySelector("#loann").value.trim(), slow: Number(root.querySelector("#loslow").value) } });
        V.toast("Saved");
        drawLive();
      } else if (act === "open") {
        player = await V.api("/api/moderation/player/" + encodeURIComponent(user));
        drawPlayers();
      } else if (act === "acct-check" || act === "acct-move") {
        const old = root.querySelector("#loaccold").value.trim();
        if (!old) return V.toast("Type the address they say is on the account.", true);
        if (act === "acct-check") {
          account = { user, result: await V.api("/api/moderation/account-check", { method: "POST", json: { user_id: user, email: old } }) };
          drawPlayers();
          root.querySelector("#loaccold").value = old;
          return;
        }
        const to = root.querySelector("#loaccnew").value.trim(), google = root.querySelector("#loaccgoogle").checked;
        if (!to) return V.toast("Type the new address.", true);
        if (!(await V.confirmBox({ title: `Move ${name}'s account?`, ok: "Move it", danger: true,
          body: `The account will sign in with <b>${esc(to)}</b> from now on${google ? ", its Google sign-in comes off" : ""}, and it is signed out on every phone. Whoever reads that mailbox owns the account. This can only be undone by moving it back.` }))) return;
        const res = await V.api("/api/moderation/account-move", { method: "POST", json: { user_id: user, name, old_email: old, new_email: to, drop_google: google } });
        V.toast(`Moved. ${res.sessions_ended} session${res.sessions_ended === 1 ? "" : "s"} ended${res.google_removed ? ", Google taken off" : ""}.`);
        account = null;
        player = await V.api("/api/moderation/player/" + encodeURIComponent(user));
        drawPlayers();
      } else if (act === "del-start") {
        const mail = root.querySelector("#lodelmail").value.trim();
        if (!mail) return V.toast("Type the address the request came from.", true);
        deletion = await V.api("/api/moderation/deletion-start", { method: "POST", json: { email: mail } });
        deletion.mail = mail;
        root.querySelector("#lodelout").innerHTML = deletionBox();
      } else if (act === "del-finish") {
        const code = root.querySelector("#lodelcode").value.trim();
        if (!deletion || !code) return V.toast("Type the code they sent back.", true);
        if (!(await V.confirmBox({ title: "Delete this account for good?", ok: "Delete it", danger: true,
          body: `${deletion.players.length ? deletion.players.map((p) => esc(p.name)).join(", ") : "The account"} and everything kept for it goes: heroes, progress, purchases, chat, guild membership. It can't be undone.` }))) return;
        const res = await V.api("/api/moderation/deletion-finish", { method: "POST", json: { email: deletion.mail, code } });
        if (!res.ok) return V.toast(res.message || "That didn't work.", true);
        V.toast("The account is deleted.");
        deletion = null; player = null; found = [];
        drawPlayers();
      } else if (act === "restore") {
        if (!(await V.confirmBox({ title: `Put ${name}'s save back to ${at}?`, ok: "Put it back", danger: true,
          body: "Everything they did since is undone (the save as it is now is kept as a copy, so this can be undone too). Do it while they're not playing if you can." }))) return;
        await V.api("/api/moderation/restore", { method: "POST", json: { user_id: user, copy: Number(copy), at, name } });
        V.toast(`${name}'s save is back to ${at}`);
        player = await V.api("/api/moderation/player/" + encodeURIComponent(user));
        drawPlayers();
      } else if (act === "mailto") {
        to = { user_id: user, name };
        drawMail();
        root.querySelector("#lomail").scrollIntoView({ behavior: "smooth" });
      } else if (act === "toall") {
        to = null;
        drawMail();
      } else if (act === "send") {
        const t = root.querySelector("#lotitle").value.trim(), body = root.querySelector("#lobody").value.trim();
        if (!t || !body) return V.toast("A letter needs a title and words.", true);
        const gift = readGift(), daysMail = Number(root.querySelector("#lodaysmail").value);
        const fresh = !to && root.querySelector("#lonew").checked;
        if (!(await V.confirmBox({ title: `Send to ${to ? esc(to.name) : "everyone"}?`, ok: "Send", danger: !to,
          body: `<b>${esc(t)}</b><br>${esc(body)}<br><br>Gift: ${giftText(gift)}<br>It reaches ${to ? "them" : "every player" + (fresh ? ", new ones too," : "")} at their next login in the next ${daysMail} day${daysMail === 1 ? "" : "s"}, once.` }))) return;
        await V.api("/api/moderation/mail", { method: "POST", json: { user_id: to ? to.user_id : null, name: to ? to.name : "", title: t, body, gift, days: daysMail, new_players: fresh } });
        V.toast("Sent");
        to = null;
        await loadMail();
        drawMail();
      } else if (act === "stop") {
        if (!(await V.confirmBox({ title: `Stop "${title}"?`, ok: "Stop", body: "Players who haven't got it yet won't. Those who have keep it." }))) return;
        await V.api("/api/moderation/mail-cancel", { method: "POST", json: { id: Number(id), title } });
        await loadMail();
        drawMail();
      }
    } catch (err) { V.toast(err.message, true); }
  }

  // The search box and the days picker aren't buttons.
  document.addEventListener("submit", async (e) => {
    if (!root || e.target.id !== "lofind") return;
    e.preventDefault();
    lastQuery = root.querySelector("#loq").value.trim();
    try { found = await V.api("/api/moderation/players?q=" + encodeURIComponent(lastQuery)); player = null; drawPlayers(); }
    catch (err) { V.toast(err.message, true); }
  });
  document.addEventListener("change", async (e) => {
    if (!root || e.target.id !== "lodays") return;
    days = Number(e.target.value);
    try { await loadMetrics(); drawMetrics(); } catch (err) { V.toast(err.message, true); }
  });

  window.LiveOps = { mount, unmount };
})();
