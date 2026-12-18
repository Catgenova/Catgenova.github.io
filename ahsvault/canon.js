// AH Vault Lore tab: the canon sheet. One line for each of the world's names (a place, a people, a figure, an event,
// a thing), so that whoever writes lore next has the facts to keep to. Under each name the page shows where the written
// lore says it (sect lore, hero lore, the Storymap's notes, narration lines), read as the page opens: nothing of that is
// stored. A name carries tags: a hero, a sect, an event on the sheet, or any word; a tag picked shows everything that
// carries it. The side panel is what there is to settle: questions people wrote on a name, a name still used that the
// sheet says not to use, names in the lore that aren't on the sheet (with the one each is spelled almost like), and
// names on the sheet the lore never says. The page reads names, not meaning: two lines of lore that disagree are found
// by a reader, who writes it on the name as a question to settle.
(function () {
  "use strict";
  const KINDS = [["place", "Places"], ["people", "Peoples"], ["figure", "Figures"], ["event", "Events"], ["thing", "Things"]];
  const KIND_NAME = { place: "Place", people: "People", figure: "Figure", event: "Event", thing: "Thing" };
  let V, root = null, entries = [], sources = [], rep = null, heroes = [], sects = [];
  let filter = { q: "", kind: "", tag: "" }, open = new Set(), draft = null, busy = false, time = null;
  const UNITS = ["day", "week", "month", "year"];

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const keyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const same = (a, b) => Lore.bare(a).toLowerCase() === Lore.bare(b).toLowerCase();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
  const live = () => entries.filter((e) => e.kind !== "ignore");

  // ---- tags --------------------------------------------------------------------------------------------------------

  // What a tag is: a hero, a sect, an event on the sheet, or just a word.
  function tagOf(t) {
    const hero = heroes.find((h) => same(h.name, t));
    if (hero) return { type: "hero", text: hero.name, link: `#/c/${hero.id}`, cls: "el-" + (hero.element || "") };
    const sect = sects.find((s) => same(s.name, t));
    if (sect) return { type: "sect", text: sect.name, link: `#/sects/${sect.key}`, cls: "" };
    const ev = entries.find((e) => e.kind === "event" && same(e.name, t));
    if (ev) return { type: "event", text: ev.name, id: ev.id, cls: "" };
    return { type: "word", text: t, cls: "" };
  }
  const MARK = { hero: "", sect: "◆ ", event: "✦ ", word: "# " };
  const chip = (t, extra = "") => {
    const k = tagOf(t);
    return `<button class="chip cn-tag cn-${k.type} ${k.cls}${same(filter.tag, t) ? " on" : ""}" data-tag="${esc(k.text)}" title="${esc(`${k.type === "word" ? "Tag" : k.type[0].toUpperCase() + k.type.slice(1)}: show everything tagged ${k.text}`)}">${MARK[k.type]}${esc(k.text)}${extra}</button>`;
  };
  // An event carries itself, so picking it as a tag shows the event with what is tagged with it.
  const tagsOf = (e) => e.tags || [];
  const hasTag = (e, t) => tagsOf(e).some((x) => same(x, t)) || (e.kind === "event" && same(e.name, t));

  // ---- reading -----------------------------------------------------------------------------------------------------

  async function read() {
    const [state, sx, sm, cn] = await Promise.all([V.load(), V.api("/api/sects").catch(() => ({ sects: [] })), V.api("/api/storymap").catch(() => ({})), V.api("/api/canon")]);
    heroes = (state.characters || []).filter((c) => String(c.name || "").trim());
    const by = new Map();
    for (const s of sx.sects || []) by.set(s.key, { key: s.key, name: s.name, lore: s.lore || "" });
    for (const c of heroes) { const k = keyOf(c.sect); if (k && !by.has(k)) by.set(k, { key: k, name: String(c.sect).trim(), lore: "" }); }
    sects = [...by.values()];
    entries = cn.entries || [];
    sources = Lore.sourcesOf({ characters: heroes, sects, storymap: sm, lines: state.lines || [] });
    recount();
  }
  function recount() { rep = Lore.report({ entries, sources, heroes, sects }); }

  async function mount(el) {
    unmount();
    V = window.Vault; root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Reading the lore…</p>`;
    try { await read(); }
    catch (e) { if (root === el) root.innerHTML = `<div class="panel center pad">Couldn't read the lore: ${esc(e.message)}</div>`; return; }
    if (root !== el) return;
    root.onclick = onClick;
    root.oninput = (e) => { if (e.target.id === "cnfind") { filter.q = e.target.value; drawList(); } };
    draw();
  }
  function unmount() {
    root = null; draft = null; busy = false; open = new Set(); filter = { q: "", kind: "", tag: "" }; time = null;
    if (window.LoreTimeline) LoreTimeline.stop();
    const d = document.getElementById("cndlg");
    if (d && d.open) d.close();
  }

  // ---- the page ----------------------------------------------------------------------------------------------------

  const shown = () => {
    const q = filter.q.trim().toLowerCase();
    return live().filter((e) => (!filter.kind || e.kind === filter.kind) && (!filter.tag || hasTag(e, filter.tag))
      && (!q || [e.name, e.fact, e.open, ...(e.aliases || []), ...tagsOf(e)].some((x) => String(x).toLowerCase().includes(q))));
  };
  const saidCount = (e) => (rep.said.get(e.id) || []).reduce((n, x) => n + x.n, 0);

  function row(e) {
    const said = rep.said.get(e.id) || [], n = saidCount(e), wide = open.has(e.id);
    return `<article class="cn-row${e.open ? " unsettled" : ""}" id="cn-${esc(e.id)}">
      <header><h3>${esc(e.name)}</h3>${(e.aliases || []).length ? `<span class="cn-aka">also ${e.aliases.map(esc).join(", ")}</span>` : ""}${whenOf(e)}
        <span class="spacer"></span>${e.open ? `<span class="chip cn-warn">to settle</span>` : ""}<button class="ghost small" data-edit="${esc(e.id)}">Edit</button></header>
      <p class="cn-fact">${esc(e.fact)}</p>
      ${tagsOf(e).length ? `<div class="cn-tags">${tagsOf(e).map((t) => chip(t)).join("")}</div>` : ""}
      ${e.open ? `<p class="cn-open"><b>To settle</b> ${esc(e.open)}</p>` : ""}
      ${(e.avoid || []).length ? `<p class="cn-said">Never: ${e.avoid.map(esc).join(", ")}</p>` : ""}
      <p class="cn-said">${n ? `Said ${n === 1 ? "once" : n + " times"}: ${said.map((x) => `<a href="${esc(sources[x.source].link)}">${esc(sources[x.source].title)}</a>${x.n > 1 ? ` <span class="muted">${x.n}</span>` : ""}`).join(" · ")}
        <button class="link" data-lines="${esc(e.id)}" aria-expanded="${wide}">${wide ? "hide the lines" : "show the lines"}</button>` : `<span class="muted">Not said in the written lore yet.</span>`}</p>
      ${wide ? `<ul class="cn-quotes">${said.flatMap((x) => x.quotes.map((q) => `<li><b>${esc(sources[x.source].title)}</b> ${esc(q)}</li>`)).join("")}</ul>` : ""}
    </article>`;
  }

  // An event's place in time, in words: "6 days before The fall of Cryst".
  function whenOf(e) {
    const w = e.kind === "event" && Lore.when(e.when);
    if (!w) return "";
    const centre = entries.find((x) => x.kind === "event" && x.id !== e.id && (Lore.when(x.when) || {}).centre);
    return `<span class="cn-whenis">${w.centre ? "the centre of the timeline" : esc(Lore.whenText(w)) + (centre ? " " + esc(centre.name) : "")}</span>`;
  }
  // Events in the order they happened, the ones not placed last; every other kind by name.
  const inOrder = (a, b) => {
    const x = a.kind === "event" && Lore.when(a.when), y = b.kind === "event" && Lore.when(b.when);
    return (x && y ? x.days - y.days : !!y - !!x) || Lore.bare(a.name).localeCompare(Lore.bare(b.name));
  };

  // The timeline, between the tags and the list: drawn by timeline.js once the page is in place.
  function timeHTML() {
    time = Lore.timeline(entries, heroes);
    if (!time.events.length && !time.unplaced.length) return "";
    const said = time.events.map((e) => `${e.name}, ${e.when.centre ? "the centre" : Lore.whenText(e.when)}`).join("; ");
    return `<section class="cn-time" aria-label="Timeline">
      <div class="cn-timehead"><h2>Timeline</h2>
        <span class="muted small">${time.centre ? `how long before or after <b>${esc(time.centre.name)}</b> · each mark is ten times as far in time · a hero's thread joins the events it is in`
          : time.events.length ? "no event is its centre yet: open one and make it the centre" : "open an event and say when it happened to place it here"}</span></div>
      ${time.events.length ? `<canvas id="cntime" class="cn-timeline" role="img" aria-label="The timeline: ${esc(said)}"></canvas>` : ""}
      ${time.unplaced.length ? `<p class="cn-unplaced small"><span class="muted">Not placed yet</span>${time.unplaced.map((e) => `<button class="chip cn-tag cn-event" data-edit="${esc(e.id)}" title="Say when it happened">${esc(e.name)}</button>`).join("")}</p>` : ""}
    </section>`;
  }
  function startTime() {
    const c = root && root.querySelector("#cntime");
    if (!window.LoreTimeline) return;
    if (!c) return LoreTimeline.stop();
    LoreTimeline.start(c, time, { tag: filter.tag, pick: (name) => { filter.tag = same(filter.tag, name) ? "" : name; draw(); } });
  }

  function listHTML() {
    const list = shown();
    if (!live().length) return `<div class="panel pad"><b>Nothing on the sheet yet.</b> <span class="muted">Add the world's names one at a time, or start from the names the page found in the lore, on the right.</span></div>`;
    if (!list.length) return `<div class="panel pad muted">No name matches. <button class="link" data-clear="1">Show all</button></div>`;
    return KINDS.map(([kind, title]) => {
      const mine = list.filter((e) => e.kind === kind).sort(inOrder);
      return mine.length ? `<h2 class="cn-kind">${title} <span class="muted small">${mine.length}</span></h2><div class="panel cn-list">${mine.map(row).join("")}</div>` : "";
    }).join("");
  }

  // Every tag in use, by what it is, with how many names carry it.
  function tagBar() {
    const count = new Map();
    for (const e of live()) for (const t of tagsOf(e)) { const k = tagOf(t); const id = k.type + ":" + k.text.toLowerCase(); count.set(id, { k, n: ((count.get(id) || {}).n || 0) + 1 }); }
    if (!count.size) return `<p class="muted small cn-tagbar">No tags yet: open a name and tag it with a hero, a sect or an event.</p>`;
    const groups = [["hero", "Heroes"], ["sect", "Sects"], ["event", "Events"], ["word", "Other"]];
    return `<div class="cn-tagbar">${groups.map(([type, title]) => {
      const mine = [...count.values()].filter((x) => x.k.type === type).sort((a, b) => b.n - a.n || a.k.text.localeCompare(b.k.text));
      return mine.length ? `<span class="cn-taggroup"><span class="muted small">${title}</span> ${mine.map((x) => chip(x.k.text, ` <i>${x.n}</i>`)).join(" ")}</span>` : "";
    }).join("")}</div>`;
  }

  function pickedTag() {
    if (!filter.tag) return "";
    const k = tagOf(filter.tag), n = shown().length;
    return `<div class="cn-picked">Tagged <b>${esc(k.text)}</b> <span class="muted">${plural(n, "name")}</span>
      ${k.link ? `<a href="${esc(k.link)}">open the ${k.type}</a> ` : ""}<button class="link" data-tag="${esc(k.text)}">show all</button></div>`;
  }

  function side() {
    const qs = live().filter((e) => e.open);
    const byId = new Map(entries.map((e) => [e.id, e]));
    const goto = (e) => `<button class="link" data-goto="${esc(e.id)}">${esc(e.name)}</button>`;
    const where = (c) => c.sources.slice(0, 3).map((i) => `<a href="${esc(sources[i].link)}">${esc(sources[i].title)}</a>`).join(", ") + (c.sources.length > 3 ? ` and ${c.sources.length - 3} more` : "");
    const ignored = entries.filter((e) => e.kind === "ignore");
    const unsaid = rep.unsaid.map((id) => byId.get(id)).filter(Boolean);
    return `<div class="panel cn-settle">
      <h2>To settle</h2>
      <h3>Questions <span class="muted small">${qs.length}</span></h3>
      ${qs.map((e) => `<p class="small">${goto(e)} ${esc(e.open)}</p>`).join("") || `<p class="muted small">None written. When two lines of lore disagree, write it on the name.</p>`}
      <h3>Not to be used, still used <span class="muted small">${rep.avoided.length}</span></h3>
      ${rep.avoided.map((a) => { const e = byId.get(a.id); return `<p class="small"><b>${esc(a.form)}</b> for ${e ? goto(e) : ""} in <a href="${esc(sources[a.source].link)}">${esc(sources[a.source].title)}</a><span class="cn-quote">${esc(a.quote)}</span></p>`; }).join("")
        || `<p class="muted small">Nothing the sheet rules out is in the lore.</p>`}
      <h3>In the lore, not on the sheet <span class="muted small">${rep.candidates.length}</span></h3>
      ${rep.candidates.slice(0, 40).map((c) => `<div class="cn-cand"><div><b>${esc(c.name)}</b> <span class="muted small">${c.n > 1 ? c.n + " times, " : ""}${where(c)}</span>
          ${c.near ? `<div class="cn-near small">Spelled almost like <b>${esc(c.near)}</b>: the same name?</div>` : ""}<span class="cn-quote">${esc(c.quote)}</span></div>
          <span class="cn-candacts"><button class="ghost small" data-add="${esc(c.name)}">Add</button><button class="link small" data-skip="${esc(c.name)}" title="It isn't a name: stop offering it">Not a name</button></span></div>`).join("")
        || `<p class="muted small">Every name the page can find in the lore is on the sheet.</p>`}
      ${rep.candidates.length > 40 ? `<p class="muted small">and ${rep.candidates.length - 40} more</p>` : ""}
      <h3>On the sheet, not in the lore yet <span class="muted small">${unsaid.length}</span></h3>
      ${unsaid.length ? `<p class="small">${unsaid.map(goto).join(" · ")}</p>` : `<p class="muted small">The lore says every name on the sheet.</p>`}
      ${ignored.length ? `<details class="cn-ignored"><summary class="small muted">${plural(ignored.length, "word")} set aside as not a name</summary>
        <p class="small">${ignored.map((e) => `${esc(e.name)} <button class="link small" data-unskip="${esc(e.id)}">bring back</button>`).join(" · ")}</p></details>` : ""}
      <p class="muted small cn-how">The page reads names: heroes and sects are known already and aren't listed. It can't tell whether two lines of lore agree. A reader who finds they don't writes it on the name, and it shows here.</p>
    </div>`;
  }

  function drawList() {
    const box = root && root.querySelector("#cnlist");
    if (box) box.innerHTML = pickedTag() + listHTML();
  }

  function draw() {
    if (!root) return;
    const n = (kind) => sources.filter((s) => s.kind === kind).length;
    const settle = live().filter((e) => e.open).length + rep.avoided.length + rep.candidates.length;
    const y = window.scrollY;
    root.innerHTML = `<div class="md cn">
      <div class="ab-bar"><span class="crumbs"><h1>Lore</h1></span><span class="spacer"></span>
        <span class="count">${plural(live().length, "name")} · ${settle} to settle · read from ${plural(n("sect"), "sect")}, ${plural(n("hero"), "hero", "heroes")}, ${plural(n("storymap"), "Storymap note")} and ${plural(n("narration"), "narration scene")}</span></div>
      <div class="cn-tools">
        <input id="cnfind" type="search" placeholder="Find a name, a word of its line, or a tag" aria-label="Find a name" value="${esc(filter.q)}">
        <span class="cn-kinds">${[["", "All"], ...KINDS].map(([k, t]) => `<button class="opt${filter.kind === k ? " on" : ""}" data-kind="${k}" aria-pressed="${filter.kind === k}">${t}</button>`).join("")}</span>
        <button class="primary" data-new="1">Add a name</button>
      </div>
      ${tagBar()}
      ${timeHTML()}
      <div class="cn-cols"><section id="cnlist">${pickedTag()}${listHTML()}</section><aside>${side()}</aside></div>
    </div>`;
    startTime();
    window.scrollTo(0, y);
  }

  // ---- the editor --------------------------------------------------------------------------------------------------

  // Tags a name could take: the heroes, sects and events its own line names, then the heroes and sects whose lore says it.
  function suggestions() {
    const m = Lore.matcher([...heroes.map((h) => ({ key: h.name, forms: [h.name] })), ...sects.map((s) => ({ key: s.name, forms: [s.name], plural: true })),
      ...entries.filter((e) => e.kind === "event" && e.id !== draft.id).map((e) => ({ key: e.name, forms: [e.name, ...(e.aliases || [])] }))]);
    const out = Lore.scan(`${draft.name}. ${draft.fact}. ${draft.aliases}. ${draft.open}`, m).map((h) => h.key);
    if (draft.id) for (const x of rep.said.get(draft.id) || []) { const s = sources[x.source]; if (s.kind === "hero") out.push(s.title); if (s.kind === "sect") out.push(s.title.replace(/ \(sect\)$/, "")); }
    return [...new Set(out)].filter((t) => !draft.tags.some((x) => same(x, t)) && !same(t, draft.name)).slice(0, 10);
  }

  function tagArea() {
    const sug = suggestions();
    return `<div class="cn-tags">${draft.tags.map((t) => { const k = tagOf(t); return `<span class="chip cn-tag cn-${k.type} ${k.cls}">${MARK[k.type]}${esc(k.text)}<button type="button" class="cn-x" data-untag="${esc(t)}" aria-label="Remove the tag ${esc(k.text)}">×</button></span>`; }).join("")
        || `<span class="muted small">No tags yet.</span>`}</div>
      ${sug.length ? `<div class="cn-sug small"><span class="muted">Suggested</span>${sug.map((t) => { const k = tagOf(t); return `<button type="button" class="chip cn-tag cn-${k.type} ${k.cls}" data-addtag="${esc(t)}">+ ${esc(k.text)}</button>`; }).join("")}</div>` : ""}`;
  }

  function edit(e, name) {
    const w = (e && Lore.when(e.when)) || null;
    draft = e ? { id: e.id, name: e.name, kind: e.kind, fact: e.fact, aliases: (e.aliases || []).join(", "), avoid: (e.avoid || []).join(", "), open: e.open || "", tags: [...tagsOf(e)] }
      : { id: "", name: name || "", kind: filter.kind || "place", fact: "", aliases: "", avoid: "", open: "", tags: filter.tag ? [tagOf(filter.tag).text] : [] };
    Object.assign(draft, { wside: !w ? "" : w.centre ? "centre" : w.side, wamount: w && !w.centre ? String(w.amount) : "", wunit: w && !w.centre ? w.unit : "day", wabout: !!(w && w.about) });
    // The timeline's centre, when it is another event: this one is placed before or after it, and can't be the centre too.
    const centre = entries.find((x) => x.kind === "event" && x.id !== draft.id && (Lore.when(x.when) || {}).centre);
    const far = draft.wside === "before" || draft.wside === "after";
    let d = document.getElementById("cndlg");
    if (!d) { d = document.createElement("dialog"); d.id = "cndlg"; d.className = "cn-dlg"; document.body.append(d); }
    const used = [...new Set(live().flatMap(tagsOf))];
    const options = [...heroes.map((h) => h.name), ...sects.map((s) => s.name), ...entries.filter((x) => x.kind === "event").map((x) => x.name), ...used];
    d.innerHTML = `<form class="cf" id="cnform">
      <h2>${e ? "Edit " + esc(e.name) : "Add a name"}</h2>
      <div class="cn-two"><label>Name<input id="cnname" maxlength="80" required value="${esc(draft.name)}" placeholder="The Dragon's city"></label>
        <label>What it is<select id="cnkind">${KINDS.map(([k]) => `<option value="${k}"${k === draft.kind ? " selected" : ""}>${KIND_NAME[k]}</option>`).join("")}</select></label></div>
      <label>In one line<textarea id="cnfact" rows="2" maxlength="300" required placeholder="What the lore agrees on about it, in a sentence.">${esc(draft.fact)}</textarea></label>
      <div class="cn-two"><label title="Other names the lore uses for it: they count as the same name">Also called<input id="cnaliases" maxlength="400" value="${esc(draft.aliases)}" placeholder="separated by commas"></label>
        <label title="Old or wrong names: lore that still uses one is listed under To settle">Never call it<input id="cnavoid" maxlength="400" value="${esc(draft.avoid)}" placeholder="separated by commas"></label></div>
      <div id="cnwhen"${draft.kind === "event" ? "" : " hidden"}>
        <label for="cnwside">On the timeline <span class="cn-hint">${centre ? `how long before or after ${esc(centre.name)}` : "one event is its centre; the others say how long before or after it"}</span></label>
        <div class="cn-whenline">
          <select id="cnwside" aria-label="Where on the timeline">
            <option value=""${draft.wside === "" ? " selected" : ""}>Not placed</option>
            <option value="centre"${draft.wside === "centre" ? " selected" : ""}${centre ? " disabled" : ""}>The centre${centre ? ` (it is ${esc(centre.name)})` : ""}</option>
            <option value="before"${draft.wside === "before" ? " selected" : ""}>Before${centre ? " " + esc(centre.name) : " the centre"}</option>
            <option value="after"${draft.wside === "after" ? " selected" : ""}>After${centre ? " " + esc(centre.name) : " the centre"}</option>
          </select>
          <span class="cn-about"><input type="checkbox" id="cnwabout"${draft.wabout ? " checked" : ""}${far ? "" : " disabled"}><label for="cnwabout">about</label></span>
          <input id="cnwamount" type="number" min="0" max="999999" step="any" inputmode="decimal" aria-label="How many" placeholder="how many" value="${esc(draft.wamount)}"${far ? " required" : " disabled"}>
          <select id="cnwunit" aria-label="Days, weeks, months or years"${far ? "" : " disabled"}>${UNITS.map((u) => `<option value="${u}"${u === draft.wunit ? " selected" : ""}>${u}s</option>`).join("")}</select>
        </div>
      </div>
      <label for="cntag">Tags <span class="cn-hint">a hero, a sect, an event on the sheet, or any word</span></label>
      <div id="cntags">${tagArea()}</div>
      <div class="cn-addtag"><input id="cntag" list="cntaglist" maxlength="60" placeholder="Type a tag and press Enter" autocomplete="off"><button type="button" class="ghost" data-pushtag="1">Tag</button></div>
      <datalist id="cntaglist">${[...new Set(options)].map((o) => `<option value="${esc(o)}">`).join("")}</datalist>
      <label title="A question the lore leaves open, or two lines of it that disagree">To settle<textarea id="cnopen" rows="2" maxlength="600" placeholder="Leave empty when there is nothing to settle.">${esc(draft.open)}</textarea></label>
      <div class="row end">${e ? `<button type="button" class="danger" data-remove="1">Take off the sheet</button><span class="spacer"></span>` : ""}
        <button type="button" data-cancel="1">Cancel</button><button class="primary" id="cnsave">Save</button></div></form>`;
    const sync = () => {
      for (const k of ["name", "kind", "fact", "aliases", "avoid", "open", "wside", "wamount", "wunit"]) draft[k] = d.querySelector("#cn" + k).value;
      draft.wabout = d.querySelector("#cnwabout").checked;
    };
    // The timeline's row is an event's only, and its "how long" is for one placed before or after the centre.
    const timed = () => {
      const event = d.querySelector("#cnkind").value === "event", side = d.querySelector("#cnwside").value, on = event && (side === "before" || side === "after");
      d.querySelector("#cnwhen").hidden = !event;
      for (const id of ["cnwabout", "cnwamount", "cnwunit"]) d.querySelector("#" + id).disabled = !on;
      d.querySelector("#cnwamount").required = on;
    };
    d.querySelector("#cnkind").onchange = d.querySelector("#cnwside").onchange = timed;
    const whenWords = () => {
      if (draft.kind !== "event" || !draft.wside) return "";
      if (draft.wside === "centre") return "centre";
      const n = Math.round(Math.abs(Number(draft.wamount) || 0) * 100) / 100;
      return `${draft.wabout ? "about " : ""}${n} ${draft.wunit}${n === 1 ? "" : "s"} ${draft.wside}`;
    };
    const retag = () => { sync(); d.querySelector("#cntags").innerHTML = tagArea(); };
    const push = () => {
      const box = d.querySelector("#cntag");
      for (const t of Lore.list(box.value)) if (!draft.tags.some((x) => same(x, t))) draft.tags.push(tagOf(t).text);
      box.value = ""; retag(); box.focus();
    };
    d.onclick = async (ev) => {
      const t = ev.target;
      if (t.dataset.cancel) return d.close();
      if (t.dataset.pushtag) return push();
      if (t.dataset.addtag) { draft.tags.push(t.dataset.addtag); return retag(); }
      if (t.dataset.untag) { draft.tags = draft.tags.filter((x) => x !== t.dataset.untag); return retag(); }
      if (t.dataset.remove) {
        d.close();
        if (!(await V.confirmBox({ title: `Take ${e.name} off the sheet?`, body: "Its line, its tags and its question go with it. The lore itself isn't touched.", ok: "Take it off" }))) return;
        return save(() => V.api("/api/canon/" + e.id, { method: "PUT", json: { removed: true } }), `${e.name} is off the sheet.`);
      }
    };
    d.querySelector("#cntag").onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === ",") { ev.preventDefault(); push(); } };
    d.querySelector("#cnfact").oninput = d.querySelector("#cnname").oninput = () => { sync(); d.querySelector("#cntags").innerHTML = tagArea(); };
    d.querySelector("#cnform").onsubmit = (ev) => {
      ev.preventDefault();
      sync();
      for (const t of Lore.list(d.querySelector("#cntag").value)) if (!draft.tags.some((x) => same(x, t))) draft.tags.push(tagOf(t).text);
      const json = { name: draft.name, kind: draft.kind, fact: draft.fact, aliases: Lore.list(draft.aliases), avoid: Lore.list(draft.avoid), open: draft.open, tags: draft.tags, when: whenWords() };
      d.close();
      save(() => (draft.id ? V.api("/api/canon/" + draft.id, { method: "PUT", json }) : V.api("/api/canon", { method: "POST", json })), `${draft.name} saved.`, () => edit(e, name));
    };
    d.showModal();
    d.querySelector(e || name ? "#cnfact" : "#cnname").focus();
  }

  // Saves, reads the sheet again and redraws; on a refusal says why (and, from the editor, opens it again).
  async function save(send, done, again) {
    if (busy) return;
    busy = true;
    try {
      await send();
      entries = (await V.api("/api/canon")).entries || [];
      recount(); draw();
      V.toast(done);
    } catch (err) {
      V.toast(err.message, true);
      if (again) { const kept = draft; again(); if (kept) { draft = kept; refill(); } }
    } finally { busy = false; }
  }
  function refill() {
    const d = document.getElementById("cndlg");
    if (!d || !draft) return;
    for (const k of ["name", "kind", "fact", "aliases", "avoid", "open", "wside", "wamount", "wunit"]) d.querySelector("#cn" + k).value = draft[k];
    d.querySelector("#cnwabout").checked = draft.wabout;
    d.querySelector("#cnkind").onchange(); // the timeline's row as the kind and the side typed have it
    d.querySelector("#cntags").innerHTML = tagArea();
  }

  // ---- hands -------------------------------------------------------------------------------------------------------

  function onClick(ev) {
    const t = ev.target.closest("button, a") || ev.target;
    const d = t.dataset || {};
    if (d.tag !== undefined) { filter.tag = same(filter.tag, d.tag) ? "" : d.tag; draw(); return; }
    if (d.kind !== undefined) { filter.kind = d.kind; draw(); return; }
    if (d.clear) { filter = { q: "", kind: "", tag: "" }; draw(); return; }
    if (d.new) return edit(null);
    if (d.edit) return edit(entries.find((e) => e.id === d.edit));
    if (d.add) return edit(null, d.add);
    if (d.lines) { if (!open.delete(d.lines)) open.add(d.lines); drawList(); return; }
    if (d.skip) return save(() => V.api("/api/canon", { method: "POST", json: { name: d.skip, kind: "ignore" } }), `${d.skip} won't be offered again.`);
    if (d.unskip) return save(() => V.api("/api/canon/" + d.unskip, { method: "PUT", json: { removed: true } }), "Brought back.");
    if (d.goto) {
      if (!shown().some((e) => e.id === d.goto)) { filter = { q: "", kind: "", tag: "" }; draw(); }
      const el = root.querySelector("#cn-" + d.goto);
      if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
    }
  }

  window.Canon = { mount, unmount };
})();
