// AH Vault chat: messages between the vault's people, kept on the Sheet's
// Chat tab. Polls for new messages while open; vault.js keeps an unread
// count on the nav tab while you're elsewhere.
(function () {
  "use strict";
  let V, root = null, msgs = [], total = 0, timer = 0, sending = false;

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  function day(iso) {
    const d = new Date(iso), t = new Date();
    const y = new Date(t); y.setDate(t.getDate() - 1);
    if (d.toDateString() === t.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
  }
  // Links, plus character (c001) and task (t0003) ids into the vault. Escaped first.
  function linkify(text) {
    return esc(text)
      .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
      .replace(/(^|[\s(])(c\d{3,6})\b/g, (m, pre, id) => `${pre}<a href="#/c/${id}">${id}</a>`)
      .replace(/(^|[\s(])(t\d{4,6})\b/g, (m, pre, id) => `${pre}<a href="#/tasks/card/${id}">${id}</a>`);
  }
  const me = () => V.session().email;

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading chat…</p>`;
    try {
      const res = await V.api("/api/chat");
      msgs = res.messages; total = res.total;
    } catch (e) { if (root) root.innerHTML = `<div class="panel center pad">Couldn't load the chat: ${esc(e.message)}</div>`; return; }
    if (!root) return;
    shell();
    draw(true);
    V.chatSeen(total);
    timer = setInterval(poll, 5000);
  }
  function unmount() { clearInterval(timer); root = null; }

  function shell() {
    const st = V.state();
    root.innerHTML = `<div class="ch">
      <div class="ab-bar"><span class="crumbs"><h1>Chat</h1><span class="sep">/</span><b id="chcount"></b></span>
        <span class="spacer"></span><a class="count" href="${esc(st.links.sheet)}" target="_blank" rel="noopener">Kept on the Sheet's Chat tab</a></div>
      <div class="ch-log" id="chlog" aria-live="polite"></div>
      <button class="ch-new" id="chnew" hidden>New messages ↓</button>
      <form class="ch-compose" id="chform">
        <textarea id="chtext" rows="1" maxlength="4000" placeholder="Write a message. Enter sends, Shift+Enter for a new line." aria-label="Message"></textarea>
        <button class="primary" id="chsend">Send</button>
      </form></div>`;
    const ta = root.querySelector("#chtext");
    const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(160, ta.scrollHeight) + "px"; };
    ta.addEventListener("input", grow);
    // Touch keyboards have no Shift+Enter: there Enter is a new line and the Send button sends.
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (touch || window.matchMedia("(max-width: 700px)").matches) ta.placeholder = "Message";
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !touch) { e.preventDefault(); send(); } });
    root.querySelector("#chform").onsubmit = (e) => { e.preventDefault(); send(); };
    root.querySelector("#chnew").onclick = () => { scrollDown(); };
    root.querySelector("#chlog").addEventListener("scroll", () => { if (nearBottom()) root.querySelector("#chnew").hidden = true; });
    ta.focus();
  }

  const log = () => root && root.querySelector("#chlog");
  const nearBottom = () => { const l = log(); return !l || l.scrollHeight - l.scrollTop - l.clientHeight < 80; };
  function scrollDown() { const l = log(); if (l) l.scrollTop = l.scrollHeight; root.querySelector("#chnew").hidden = true; }

  function draw(stick) {
    const l = log();
    if (!l) return;
    const wasNear = nearBottom();
    let html = "", lastDay = "", prev = null;
    for (const m of msgs) {
      const d = day(m.at);
      if (d !== lastDay) { html += `<div class="ch-day"><span>${esc(d)}</span></div>`; lastDay = d; prev = null; }
      const mine = m.by === me();
      const grouped = prev && prev.by === m.by && new Date(m.at) - new Date(prev.at) < 5 * 60 * 1000;
      html += `<div class="ch-msg${mine ? " mine" : ""}${grouped ? " cont" : ""}${m.pending ? " pending" : ""}">
        ${grouped ? "" : `<div class="ch-meta"><span class="ch-av" aria-hidden="true">${esc((m.name || "?")[0].toUpperCase())}</span><b>${esc(mine ? "You" : m.name)}</b>
          <time datetime="${esc(m.at)}" title="${esc(new Date(m.at).toLocaleString())}">${esc(time(m.at))}</time></div>`}
        <div class="ch-text" title="${esc(new Date(m.at).toLocaleString())}">${linkify(m.text)}</div></div>`;
      prev = m;
    }
    l.innerHTML = html || `<div class="none-msg">No messages yet. Say hello.</div>`;
    root.querySelector("#chcount").textContent = `${msgs.filter((m) => !m.pending).length} message${msgs.length === 1 ? "" : "s"}`;
    if (stick || wasNear) scrollDown(); else if (!stick) root.querySelector("#chnew").hidden = false;
  }

  async function poll() {
    if (!root || document.visibilityState !== "visible" || sending) return;
    try {
      const res = await V.api(`/api/chat?after=${total}`);
      if (!root || !res.messages.length) return;
      merge(res);
      draw(false);
    } catch { /* next time */ }
  }
  function merge(res) {
    const have = new Set(msgs.filter((m) => !m.pending).map((m) => m.n));
    msgs = msgs.filter((m) => !m.pending).concat(res.messages.filter((m) => !have.has(m.n)));
    total = Math.max(total, res.total);
    V.chatSeen(total);
  }

  async function send() {
    const ta = root.querySelector("#chtext");
    const text = ta.value.trim();
    if (!text || sending) return;
    sending = true;
    msgs.push({ n: -1, at: new Date().toISOString(), by: me(), name: V.session().name || "", text, pending: true });
    ta.value = ""; ta.style.height = "auto";
    draw(true);
    try {
      await V.api("/api/chat", { method: "POST", json: { text } });
      const res = await V.api(`/api/chat?after=${total}`);
      if (root) { merge(res); draw(true); }
    } catch (e) {
      msgs = msgs.filter((m) => !m.pending);
      if (root) { draw(true); ta.value = text; }
      V.toast("Not sent: " + e.message, true);
    }
    sending = false;
  }

  window.Chat = { mount, unmount };
})();
