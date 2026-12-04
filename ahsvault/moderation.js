// AH Vault moderation: the game's chat (AH Summoners' global and guild channels, the last 24 hours) as players
// typed it, with the filter's version beside it, and mutes: for a while or for good. The Worker reaches the
// game's Supabase project through its `moderation` function (worker.js, moderationRoute); every mute, unmute
// and removal is written to the Sitelog.
(function () {
  "use strict";
  const LENGTHS = [["60", "1 hour"], ["1440", "24 hours"], ["10080", "7 days"], ["43200", "30 days"], ["", "Permanently"]];
  let V, root = null, msgs = [], guilds = {}, servers = {}, mutes = [], last = 0, timer = 0;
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
    try { await load(true); } catch (e) {
      if (root) root.innerHTML = `<div class="panel center pad">Couldn't load the game's chat: ${esc(e.message)}</div>`;
      return;
    }
    shell();
    draw();
    timer = setInterval(() => { if (document.visibilityState === "visible") load(false).then(draw).catch(() => {}); }, 10000);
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
        <aside class="panel md-mutes"><h2>Muted</h2><div id="mdmutes"></div></aside>
      </div></div>`;
    const w = root.querySelector("#mdwhere"), t = root.querySelector("#mdtext"), o = root.querySelector("#mdorig");
    w.onchange = () => { f.where = w.value; draw(); };
    t.oninput = () => { f.text = t.value.trim().toLowerCase(); draw(); };
    o.onchange = () => { f.original = o.checked; draw(); };
    t.value = f.text; o.checked = f.original;
    root.querySelector("#mdlog").onclick = onAction;
    root.querySelector("#mdmutes").onclick = onAction;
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
      const filtered = m.raw !== m.body, mute = mutedNow(m.user_id);
      return `<div class="md-msg${filtered ? " filtered" : ""}">
        <div class="md-meta"><time title="${esc(new Date(m.created_at).toLocaleString())}">${esc(time(m.created_at))}</time>
          <span class="chip">${esc(where(m))}</span>${many ? `<span class="chip">${esc(servers[m.server_id] || m.server_id)}</span>` : ""}
          <b>${esc(m.name)}</b>${mute ? `<span class="md-muted">muted</span>` : ""}${filtered ? `<span class="md-flag" title="The filter masked words">filtered</span>` : ""}
          <span class="spacer"></span>
          <button class="link" data-act="mute" data-user="${esc(m.user_id)}" data-name="${esc(m.name)}">${mute ? "Change mute" : "Mute"}</button>
          <button class="link danger" data-act="delete" data-id="${m.id}" data-user="${esc(m.user_id)}" data-name="${esc(m.name)}">Remove</button></div>
        <div class="md-text">${esc(f.original ? m.raw : m.body)}</div>
        ${filtered && !f.original ? `<div class="md-raw muted" title="What was typed">${esc(m.raw)}</div>` : ""}</div>`;
    }).join("") : `<div class="none-msg">No messages${f.where || f.text ? " match" : " in the last 24 hours"}.</div>`;
    root.querySelector("#mdmutes").innerHTML = mutes.length ? mutes.map((x) => `<div class="md-mute">
        <div><b>${esc(x.name || x.user_id.slice(0, 8))}</b> <span class="muted">${x.until ? "until " + esc(when(x.until)) : "permanently"}</span></div>
        ${x.reason ? `<div class="muted">${esc(x.reason)}</div>` : ""}
        <div class="muted small">by ${esc(x.muted_by)} · ${esc(when(x.created_at))}</div>
        <button data-act="unmute" data-user="${esc(x.user_id)}" data-name="${esc(x.name || "")}">Unmute</button></div>`).join("")
      : `<p class="muted">Nobody is muted.</p>`;
  }

  async function onAction(e) {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const { act, user, name, id } = b.dataset;
    try {
      if (act === "mute") {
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
