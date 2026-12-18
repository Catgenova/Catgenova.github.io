// AH Vault sitelog: every change made through the site, newest first, from
// the Sheet's Log tab. Each entry links to what it changed.
(function () {
  "use strict";
  const AREAS = ["Characters", "Art", "Narration", "Storymap", "Tasks", "Skills", "Lore", "Roadmap", "Moderation"];
  let V, root = null, entries = [], total = 0, timer = 0;
  const f = { who: "", area: "" };

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function day(iso) {
    const d = new Date(iso), t = new Date();
    const y = new Date(t); y.setDate(t.getDate() - 1);
    if (d.toDateString() === t.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
  }
  // Links into the vault are hash routes; anything else (Drive) opens a tab.
  const safeHash = (h) => (/^#\/[\w\-./%]*$/.test(h) ? h : "");
  const safeDrive = (u) => (/^https:\/\/drive\.google\.com\//.test(u) ? u : "");

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the sitelog…</p>`;
    try { await load(); } catch (e) { if (root) root.innerHTML = `<div class="panel center pad">Couldn't load the sitelog: ${esc(e.message)}</div>`; return; }
    draw();
    timer = setInterval(() => { if (document.visibilityState === "visible") load().then(draw).catch(() => {}); }, 30000);
  }
  function unmount() { clearInterval(timer); root = null; }
  // Also refresh the vault's data, so following a link shows the other person's changes.
  async function load() {
    const [res] = await Promise.all([V.api("/api/log?limit=500"), V.load(true)]);
    entries = res.entries; total = res.total;
    if (root) V.logSeen(total); // looking at it clears the badge
  }

  function draw() {
    if (!root) return;
    const st = V.state();
    const people = [...new Map(entries.map((e) => [e.by, e.name || e.by.split("@")[0]])).entries()];
    const list = entries.filter((e) => (!f.who || e.by === f.who) && (!f.area || e.area === f.area));
    const tone = (by) => (by === V.session().email ? "a" : "b"); // you: blue, the other person: amber
    let html = "", last = "";
    for (const e of list) {
      const d = day(e.at);
      if (d !== last) { html += `<li class="lg-day">${esc(d)}</li>`; last = d; }
      const link = safeHash(e.link), drive = safeDrive(e.drive);
      html += `<li class="lg-row">
        <time class="lg-time" datetime="${esc(e.at)}" title="${esc(new Date(e.at).toLocaleString())}">${esc(new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}</time>
        <span class="lg-who t-${tone(e.by)}" title="${esc(e.by)}">${esc(e.by === V.session().email ? "You" : e.name || e.by.split("@")[0])}</span>
        <span class="lg-area a-${esc(e.area.toLowerCase())}">${esc(e.area)}</span>
        <span class="lg-sum">${link ? `<a href="${esc(link)}">${esc(e.summary)}</a>` : esc(e.summary)}</span>
        <span class="lg-acts">${drive ? `<a href="${esc(drive)}" target="_blank" rel="noopener">Drive</a>` : ""}</span>
      </li>`;
    }
    root.innerHTML = `<div class="lg">
      <div class="ab-bar">
        <span class="crumbs"><h1>Sitelog</h1><span class="sep">/</span><b>${list.length === entries.length ? `${total} change${total === 1 ? "" : "s"}` : `${list.length} of ${entries.length} shown`}</b></span>
        <span class="spacer"></span>
        <label class="row" style="margin:0;gap:6px">Who<select id="lgwho" aria-label="Who">
          <option value="">Everyone</option>${people.map(([by, name]) => `<option value="${esc(by)}"${f.who === by ? " selected" : ""}>${esc(by === V.session().email ? "You" : name)}</option>`).join("")}
        </select></label>
        <div class="lg-areas" role="group" aria-label="Area">
          ${["", ...AREAS].map((a) => `<button class="opt${f.area === a ? " on" : ""}" data-area="${a}" aria-pressed="${f.area === a}">${a || "All"}</button>`).join("")}
        </div>
        <a class="count" href="${esc(st.links.sheet)}" target="_blank" rel="noopener">Open the Log tab</a>
      </div>
      <ol class="lg-list">${html || `<li class="none-msg">${entries.length ? "Nothing matches." : "No changes logged yet. Edits made from now on show up here."}</li>`}</ol>
      ${total > entries.length ? `<p class="muted small center">Showing the latest ${entries.length}. The full history is on the Sheet's Log tab.</p>` : ""}
    </div>`;
    root.querySelector("#lgwho").onchange = (e) => { f.who = e.target.value; draw(); };
    for (const b of root.querySelectorAll("[data-area]")) b.onclick = () => { f.area = b.dataset.area; draw(); };
  }

  window.Sitelog = { mount, unmount };
})();
