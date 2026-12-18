// AH Vault moderation: the game's chat (AH Summoners' global and guild channels, the last 24 hours) as players
// typed it, with the filter's version beside it, and mutes: for a while or for good. Bans (the account, and with
// "their phones too" every phone it played on) and the anticheat's review list: open cheat flags and players'
// chat reports, each marked seen once looked at. The Worker reaches the game's Supabase project through its
// `moderation` function (worker.js, moderationRoute); every mute, ban, unmute, unban and removal is written to the Sitelog.
(function () {
  // What a linked gear piece or hero shows players, in a line (the game copied it from the writer's own save).
  const piece = (g) => `${g.rarity || "?"} ${g.set || "?"} ${g.slot || "?"}${g.plus ? " +" + Number(g.plus) : ""}, lv ${Number(g.level) || 1}, main ${g.main || "?"}${(g.subs || []).length ? ", subs " + g.subs.map((x) => `${x.stat} ${Number(x.value)}`).join(" / ") : ""}`;
  const linked = (m) => m.item ? "Linked item: " + piece(m.item)
    : `Linked hero: ${m.hero.id} lv ${Number(m.hero.level) || 1}${m.hero.stars ? ", " + Number(m.hero.stars) + " stars" : ""}${(m.hero.gear || []).length ? "; wearing " + m.hero.gear.map(piece).join("; ") : "; no gear"}`;
  "use strict";
  const LENGTHS = [["60", "1 hour"], ["1440", "24 hours"], ["10080", "7 days"], ["43200", "30 days"], ["", "Permanently"]];
  const BAN_LENGTHS = [["1440", "24 hours"], ["10080", "7 days"], ["43200", "30 days"], ["", "Permanently"]];
  let V, root = null, msgs = [], guilds = {}, servers = {}, mutes = [], last = 0, timer = 0, ticks = 0;
  let review = { flags: [], reports: [], bans: [] };
  const f = { where: "", text: "", original: false };

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const when = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const where = (m) => (m.channel === "guild" ? "⚑ " + (guilds[m.guild_id] || "a guild") : "Global");
  const mutedNow = (uid) => mutes.find((x) => x.user_id === uid);

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the game's chat…</p>`;
    try { await load(true); await loadReview(); await loadErrors(); } catch (e) {
      if (root) root.innerHTML = `<div class="panel center pad">Couldn't load the game's chat: ${esc(e.message)}</div>`;
      return;
    }
    shell();
    draw();
    timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const more = ++ticks % 6 === 0 ? Promise.all([loadReview(), loadErrors()]) : Promise.resolve(); // the side lists every minute
      Promise.all([load(false), more]).then(draw).catch(() => {});
    }, 10000);
  }
  function unmount() { clearInterval(timer); root = null; }

  async function load(all) {
    const res = await V.api("/api/moderation" + (all || !last ? "" : `?after=${last}`));
    guilds = res.guilds || {}; servers = res.servers || {}; mutes = res.mutes || [];
    const since = Date.now() - 24 * 3600 * 1000;
    const have = new Set(all ? [] : msgs.map((m) => m.id));
    msgs = (all ? [] : msgs).concat(res.messages.filter((m) => !have.has(m.id))).filter((m) => new Date(m.created_at) > since);
    last = msgs.reduce((a, m) => Math.max(a, m.id), last);
  }

  async function loadReview() {
    const r = await V.api("/api/moderation/review");
    review = { flags: r.flags || [], reports: r.reports || [], bans: r.bans || [] };
  }
  const bannedNow = (uid) => review.bans.find((x) => x.user_id === uid);

  // The errors the game's phones and server sent (last 7 days); a missing route (an older Worker) just shows nothing.
  let errors = [];
  async function loadErrors() {
    try { errors = await V.api("/api/moderation/errors"); if (!Array.isArray(errors)) errors = []; } catch { errors = []; }
    try { bugs = await V.api("/api/moderation/bugs"); if (!Array.isArray(bugs)) bugs = []; } catch { bugs = []; }
  }
  // Players' bug reports (Settings › Report a bug in the game; last 30 days): open ones first.
  let bugs = [];
  const BUG_STATUS = { new: "New", seen: "Seen", fixed: "Fixed", wontfix: "Won't fix" };
  function drawBugs() {
    const open = bugs.filter((x) => x.status === "new" || x.status === "seen"), done = bugs.filter((x) => !(x.status === "new" || x.status === "seen"));
    const row = (x) => `<details class="md-mute"${x.status === "new" ? " open" : ""}>
        <summary><span class="chip">#${Number(x.id)}</span> <span class="chip">${esc(BUG_STATUS[x.status] || x.status)}</span>
          <b>${esc((x.names || []).join(", ") || "A player")}</b> <span class="muted small">${esc(when(x.at))} · ${esc(x.version)} · ${esc(x.device || x.platform || "")}</span>
          <div>${esc(x.message.length > 160 ? x.message.slice(0, 160) + "…" : x.message)}</div></summary>
        ${x.message.length > 160 ? `<div class="md-text">${esc(x.message)}</div>` : ""}
        ${(x.fights || []).length ? `<div class="muted small">Last fights: ${x.fights.map((f) => `${esc(f.mode)}${f.key ? " " + esc(f.key) : ""}${f.stage ? " " + Number(f.stage) : ""} ${f.won ? "won" : "lost"} in ${Number(f.turns)} turns (${esc(when(f.at))})`).join("; ")}</div>` : ""}
        ${x.has_save ? `<div class="muted small">A copy of the save came with it (private.bug_reports #${Number(x.id)}).</div>` : ""}
        ${x.errors ? `<pre class="md-raw muted small" style="white-space:pre-wrap">${esc(x.errors.slice(0, 1500))}</pre>` : ""}
        ${x.note ? `<div class="muted small">Note: ${esc(x.note)}</div>` : ""}
        <div>${Object.entries(BUG_STATUS).filter(([k]) => k !== x.status).map(([k, n]) => `<button data-act="bug" data-id="${Number(x.id)}" data-status="${k}">${n}</button>`).join(" ")}</div></details>`;
    root.querySelector("#mdbugs").innerHTML = bugs.length ? open.concat(done).slice(0, 40).map(row).join("")
      : `<p class="muted">No bug reports in the last 30 days.</p>`;
  }

  function shell() {
    root.innerHTML = `<div class="md">
      <div class="ab-bar"><span class="crumbs"><h1>Moderation</h1><span class="sep">/</span><b id="mdcount"></b></span>
        <span class="spacer"></span><span class="count">AH Summoners chat · the last 24 hours · refreshes every 10 s</span></div>
      <div class="md-filters">
        <select id="mdwhere" aria-label="Channel"></select>
        <input id="mdtext" type="search" placeholder="Find a player or words" aria-label="Find">
        <label class="md-check"><input type="checkbox" id="mdorig"> Show what was typed</label>
      </div>
      <div class="md-cols">
        <div class="panel md-log" id="mdlog"></div>
        <aside class="md-side">
          <div class="panel md-mutes"><h2>To review</h2><div id="mdreview"></div></div>
          <div class="panel md-mutes"><h2>Banned</h2><div id="mdbans"></div></div>
          <div class="panel md-mutes"><h2>Muted</h2><div id="mdmutes"></div></div>
          <div class="panel md-mutes"><h2>Bug reports <span class="muted small">from players, 30 days</span></h2><div id="mdbugs"></div></div>
          <div class="panel md-mutes"><h2>Game errors <span class="muted small">phones and server, 7 days</span></h2><div id="mderrors"></div></div>
        </aside>
      </div></div>`;
    const w = root.querySelector("#mdwhere"), t = root.querySelector("#mdtext"), o = root.querySelector("#mdorig");
    w.onchange = () => { f.where = w.value; draw(); };
    t.oninput = () => { f.text = t.value.trim().toLowerCase(); draw(); };
    o.onchange = () => { f.original = o.checked; draw(); };
    t.value = f.text; o.checked = f.original;
    root.querySelector("#mdlog").onclick = onAction;
    root.querySelector("#mdmutes").onclick = onAction;
    root.querySelector("#mdbans").onclick = onAction;
    root.querySelector("#mdreview").onclick = onAction;
    root.querySelector("#mdbugs").onclick = onAction;
  }

  function draw() {
    if (!root) return;
    const w = root.querySelector("#mdwhere");
    const opts = [["", "All channels"], ["global", "Global"]].concat(Object.entries(guilds).map(([id, n]) => [id, "⚑ " + n]));
    w.innerHTML = opts.map(([v, n]) => `<option value="${esc(v)}"${v === f.where ? " selected" : ""}>${esc(n)}</option>`).join("");
    const shown = msgs.filter((m) => (!f.where || (f.where === "global" ? m.channel === "global" : m.guild_id === f.where))
      && (!f.text || (m.name + " " + m.raw + " " + m.body).toLowerCase().includes(f.text)));
    root.querySelector("#mdcount").textContent = `${shown.length} message${shown.length === 1 ? "" : "s"}`;
    const many = Object.keys(servers).length > 1;
    root.querySelector("#mdlog").innerHTML = shown.length ? shown.slice().reverse().map((m) => {
      const filtered = m.raw !== m.body, mute = mutedNow(m.user_id), ban = bannedNow(m.user_id);
      return `<div class="md-msg${filtered ? " filtered" : ""}">
        <div class="md-meta"><time title="${esc(new Date(m.created_at).toLocaleString())}">${esc(time(m.created_at))}</time>
          <span class="chip">${esc(where(m))}</span>${many ? `<span class="chip">${esc(servers[m.server_id] || m.server_id)}</span>` : ""}
          <b>${esc(m.name)}</b>${mute ? `<span class="md-muted">muted</span>` : ""}${ban ? `<span class="md-muted">banned</span>` : ""}${filtered ? `<span class="md-flag" title="The filter masked words">filtered</span>` : ""}
          <span class="spacer"></span>
          <button class="link" data-act="mute" data-user="${esc(m.user_id)}" data-name="${esc(m.name)}">${mute ? "Change mute" : "Mute"}</button>
          <button class="link danger" data-act="ban" data-user="${esc(m.user_id)}" data-name="${esc(m.name)}">${ban ? "Change ban" : "Ban"}</button>
          <button class="link danger" data-act="delete" data-id="${m.id}" data-user="${esc(m.user_id)}" data-name="${esc(m.name)}">Remove</button></div>
        <div class="md-text">${esc(f.original ? m.raw : m.body)}</div>
        ${filtered && !f.original ? `<div class="md-raw muted" title="What was typed">${esc(m.raw)}</div>` : ""}
        ${m.item || m.hero ? `<div class="md-raw muted" title="What the link shows players">${esc(linked(m))}</div>` : ""}</div>`;
    }).join("") : `<div class="none-msg">No messages${f.where || f.text ? " match" : " in the last 24 hours"}.</div>`;
    root.querySelector("#mdmutes").innerHTML = mutes.length ? mutes.map((x) => `<div class="md-mute">
        <div><b>${esc(x.name || x.user_id.slice(0, 8))}</b> <span class="muted">${x.until ? "until " + esc(when(x.until)) : "permanently"}</span></div>
        ${x.reason ? `<div class="muted">${esc(x.reason)}</div>` : ""}
        <div class="muted small">by ${esc(x.muted_by)} · ${esc(when(x.created_at))}</div>
        <button data-act="unmute" data-user="${esc(x.user_id)}" data-name="${esc(x.name || "")}">Unmute</button></div>`).join("")
      : `<p class="muted">Nobody is muted.</p>`;
    root.querySelector("#mdbans").innerHTML = review.bans.length ? review.bans.map((x) => `<div class="md-mute">
        <div><b>${esc(x.name || x.user_id.slice(0, 8))}</b> <span class="muted">${x.until ? "until " + esc(when(x.until)) : "permanently"}</span></div>
        ${x.reason ? `<div class="muted">${esc(x.reason)}</div>` : ""}
        <div class="muted small">by ${esc(x.banned_by)} · ${esc(when(x.created_at))}</div>
        <button data-act="unban" data-user="${esc(x.user_id)}" data-name="${esc(x.name || "")}">Unban</button></div>`).join("")
      : `<p class="muted">Nobody is banned.</p>`;
    const flags = review.flags.map((x) => `<div class="md-mute">
        <div><span class="chip">cheat flag</span> <b>${esc(x.name || x.user_id.slice(0, 8))}</b> <span class="muted small">${esc(x.day)}</span></div>
        <div><b>${esc(x.kind)}</b> <span class="muted">${esc(typeof x.detail === "string" ? x.detail : JSON.stringify(x.detail))}</span></div>
        <div><button data-act="ban" data-user="${esc(x.user_id)}" data-name="${esc(x.name || "")}" data-why="${esc("cheat flag: " + x.kind)}">Ban</button>
          <button data-act="seen" data-flag="${x.id}">Seen</button></div></div>`);
    const reports = review.reports.map((x) => `<div class="md-mute">
        <div><span class="chip">report</span> <b>${esc(x.author_name || String(x.author).slice(0, 8))}</b> <span class="muted small">${esc(when(x.created_at))}</span></div>
        <div class="md-text">${esc(x.body)}</div>${x.raw && x.raw !== x.body ? `<div class="md-raw muted">${esc(x.raw)}</div>` : ""}
        ${x.reason ? `<div class="muted small">${esc(x.reason)}</div>` : ""}
        <div><button data-act="mute" data-user="${esc(x.author)}" data-name="${esc(x.author_name || "")}">Mute</button>
          <button data-act="ban" data-user="${esc(x.author)}" data-name="${esc(x.author_name || "")}" data-why="reported in chat">Ban</button>
          <button data-act="seen" data-report="${x.id}">Seen</button></div></div>`);
    root.querySelector("#mderrors").innerHTML = errors.length ? errors.slice(0, 30).map((x) => `<details class="md-mute">
        <summary>${x.source === "server" ? `<span class="chip md-server">server · ${esc(x.kind || "")}</span>` : `<span class="chip">${esc(x.version)}</span>`}
          <b>×${Number(x.count).toLocaleString()}</b> <span class="muted small">${esc(when(x.last_at))}</span>
          <div>${esc(x.message.length > 140 ? x.message.slice(0, 140) + "…" : x.message)}</div></summary>
        <div class="muted small">${x.source === "server"
          ? `${esc(x.type)}${x.path ? ` · ${esc(x.path)}` : ""} · in ${Number(x.phones)} half-minute${x.phones == 1 ? "" : "s"} · last on machine ${esc(x.device || "?")} · release ${esc(x.version)} · first ${esc(when(x.first_at))}`
          : `${esc(x.type)} · ${Number(x.phones)} report${x.phones == 1 ? "" : "s"}${x.signed_in === false ? ` · <span class="md-flag" title="No signed-in phone has sent this error: anyone can send one without an account, so it may not be real.">signed-out phones only</span>` : ""} · last on ${esc(x.device || "?")} (${esc(x.platform)}) · first ${esc(when(x.first_at))}`}</div>
        ${x.message.length > 140 ? `<div class="md-text">${esc(x.message)}</div>` : ""}
        <pre class="md-raw muted small" style="white-space:pre-wrap">${esc(x.stack || "")}</pre></details>`).join("")
      : `<p class="muted">No errors from phones or the server in the last 7 days.</p>`;
    drawBugs();
    root.querySelector("#mdreview").innerHTML = flags.length + reports.length ? reports.concat(flags).join("")
      : `<p class="muted">Nothing to review: no open cheat flags or chat reports in the last 14 days.</p>`;
  }

  async function onAction(e) {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const { act, user, name, id, why, flag, report, status } = b.dataset;
    try {
      if (act === "bug") {
        await V.api("/api/moderation/bug-status", { method: "POST", json: { id: Number(id), status } });
        V.toast(`Bug report #${id}: ${BUG_STATUS[status]}`);
        await loadErrors();
      } else if (act === "ban") {
        const ok = await V.confirmBox({
          title: `Ban ${name || "this player"}`, ok: "Ban", danger: true,
          body: `They can't sign in or play while it lasts; their sessions end now.<br><br>
            <select id="mdblen" aria-label="How long">${BAN_LENGTHS.map(([v, n]) => `<option value="${v}"${v === "10080" ? " selected" : ""}>${n}</option>`).join("")}</select><br><br>
            <textarea id="mdbwhy" rows="2" maxlength="300" placeholder="Reason (seen by the team, not the player)" aria-label="Reason">${esc(why || "")}</textarea><br>
            <label class="md-check"><input type="checkbox" id="mdbdev"> Their phones too (every phone this account played on, for good)</label>`,
        });
        if (!ok) return;
        const minutes = document.getElementById("mdblen").value, reason = document.getElementById("mdbwhy").value.trim(), devices = document.getElementById("mdbdev").checked;
        const r = await V.api("/api/moderation/ban", { method: "POST", json: { user_id: user, name, minutes: minutes ? Number(minutes) : null, reason, devices } });
        V.toast(`${name || "Player"} banned ${minutes ? "for " + BAN_LENGTHS.find((l) => l[0] === minutes)[1] : "permanently"}${devices ? ` (and ${r.devices || 0} phone${r.devices === 1 ? "" : "s"})` : ""}`);
        await loadReview();
      } else if (act === "unban") {
        if (!(await V.confirmBox({ title: `Unban ${name || "this player"}?`, ok: "Unban", danger: false }))) return;
        await V.api("/api/moderation/unban", { method: "POST", json: { user_id: user, name } });
        V.toast(`${name || "Player"} unbanned`);
        await loadReview();
      } else if (act === "seen") {
        await V.api("/api/moderation/seen", { method: "POST", json: { flags: flag ? [Number(flag)] : [], reports: report ? [Number(report)] : [] } });
        await loadReview();
      } else if (act === "mute") {
        const ok = await V.confirmBox({
          title: `Mute ${name}`, ok: "Mute", danger: true,
          body: `They can still play and read chat, but can't send messages in any channel.<br><br>
            <select id="mdlen" aria-label="How long">${LENGTHS.map(([v, n]) => `<option value="${v}"${v === "1440" ? " selected" : ""}>${n}</option>`).join("")}</select><br><br>
            <textarea id="mdwhy" rows="2" maxlength="300" placeholder="Reason (seen by the team, not the player)" aria-label="Reason"></textarea>`,
        });
        if (!ok) return;
        const minutes = document.getElementById("mdlen").value, reason = document.getElementById("mdwhy").value.trim();
        await V.api("/api/moderation/mute", { method: "POST", json: { user_id: user, name, minutes: minutes ? Number(minutes) : null, reason } });
        V.toast(`${name} muted ${minutes ? "for " + LENGTHS.find((l) => l[0] === minutes)[1] : "permanently"}`);
      } else if (act === "unmute") {
        if (!(await V.confirmBox({ title: `Unmute ${name || "this player"}?`, ok: "Unmute", danger: false }))) return;
        await V.api("/api/moderation/unmute", { method: "POST", json: { user_id: user, name } });
        V.toast(`${name || "Player"} unmuted`);
      } else if (act === "delete") {
        const m = msgs.find((x) => String(x.id) === id);
        if (!(await V.confirmBox({ title: "Remove this message?", body: `<b>${esc(name)}</b>: ${esc(m ? m.raw : "")}<br><br>It disappears from every player's chat.`, ok: "Remove" }))) return;
        await V.api("/api/moderation/delete", { method: "POST", json: { id: Number(id), user_id: user, name, text: m ? m.raw : "" } });
        msgs = msgs.filter((x) => String(x.id) !== id);
        V.toast("Message removed");
      }
      await load(false);
      draw();
    } catch (err) { V.toast(err.message, true); }
  }

  window.Moderation = { mount, unmount };
})();
