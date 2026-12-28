// AH Vault lore reading: what the written lore names, and who names whom. Plain functions over text (no page, no
// network), used by the Lore tab (canon.js: where each name on the sheet is said, which names in the lore aren't on it,
// which are spelled nearly like one that is) and by the Mindmap's Lore ties (sectmap.js: the heroes whose lore names
// one another). It reads names, never meaning: whether two lines of lore agree is for a person to say.
// Runs in the page (window.Lore) and under node (test/lore.mjs).
(function (root) {
  "use strict";
  const L = "A-Za-z\\u00C0-\\u024F";      // a letter
  const CAP = "A-Z\\u00C0-\\u00DE";       // a capital
  const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  /** A name as it is looked for: without a leading "the". */
  const bare = (s) => String(s || "").trim().replace(/\s+/g, " ").replace(/^the\s+/i, "");
  /** A comma list (or an array) as trimmed words. */
  const list = (v) => (Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim()).filter(Boolean);

  // One form of a name as a pattern: any run of spaces, either apostrophe, a small first letter also at the head of a
  // sentence, and (for the names of peoples and things) a plural.
  function formRe(form, plural) {
    let p = escRe(form).replace(/\s+/g, "\\s+").replace(/['’]/g, "['’]");
    const first = form[0];
    if (/[a-z]/.test(first)) p = `[${first}${first.toUpperCase()}]` + p.slice(1);
    if (plural && !/s$/i.test(form)) p += "(?:e?s)?";
    return p;
  }

  /** A matcher for `items` ([{ key, forms, plural? }]): the longest name wins where two could be read. */
  function matcher(items) {
    const alts = [];
    for (const it of items || []) for (const f of it.forms || []) {
      const form = bare(f);
      if (form.length >= 2) alts.push({ key: it.key, form, src: formRe(form, it.plural) });
    }
    alts.sort((a, b) => b.form.length - a.form.length);
    const seen = new Set(), uniq = alts.filter((a) => !seen.has(a.src) && seen.add(a.src));
    return { alts: uniq, re: uniq.length ? new RegExp(`(?<![${L}])(?:${uniq.map((a) => `(${a.src})`).join("|")})(?![${L}])`, "g") : null };
  }

  /** Every place a matcher's names are said in `text`: [{ key, form, index, text }]. */
  function scan(text, m) {
    const out = [];
    if (!m || !m.re) return out;
    m.re.lastIndex = 0;
    for (let x; (x = m.re.exec(text)); ) {
      if (!x[0].length) { m.re.lastIndex++; continue; }
      let i = 1;
      while (i < x.length && x[i] === undefined) i++;
      out.push({ key: m.alts[i - 1].key, form: m.alts[i - 1].form, index: x.index, text: x[0] });
    }
    return out;
  }

  /** A text as sentences ([{ start, text }]): a line ends one, and so does a full stop, a question or an exclamation. */
  function sentences(text) {
    const out = [];
    let at = 0;
    for (const line of String(text || "").split("\n")) {
      const re = /[^.!?…]*[.!?…]+["”’)\]]*\s*|[^.!?…]+$/g;
      for (let m; (m = re.exec(line)); ) {
        if (!m[0].length) { re.lastIndex++; continue; }
        const t = m[0].trim();
        if (t) out.push({ start: at + m.index + (m[0].length - m[0].trimStart().length), text: t });
      }
      at += line.length + 1;
    }
    return out;
  }
  // Where a sentence's first word starts: past a quote mark, a bracket or a list's bullet.
  const leadOf = (s) => s.length - s.replace(/^["“‘'(*•\-–\s]+/, "").length;
  const clip = (s, n = 240) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

  /** The words written small somewhere in `texts`: a name that is one of them ("Bit", "Tide") is also just a word. */
  function commonWords(texts) {
    const set = new Set(), re = new RegExp(`(?<![${L}])[a-z][a-z'’-]*`, "g");
    for (const t of texts || []) for (const w of String(t || "").match(re) || []) set.add(w);
    return set;
  }

  function distance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0]; row[0] = i;
      for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; }
    }
    return row[b.length];
  }

  /**
   * The heroes whose lore names one another. A hero is named when its name stands inside a sentence; at the head of
   * one it counts only if the name isn't also an ordinary word. A name used as a title before another name ("Princess
   * Aniani") is not the hero called Princess.
   * Returns { ties: [{ a, b, mutual, says: [{ by, of, quote, count }] }], by: Map(hero id -> its ties) }.
   */
  function heroTies(characters, otherTexts) {
    const chars = (characters || []).filter((c) => c && c.id && String(c.name || "").trim());
    const common = commonWords([...chars.map((c) => c.lore), ...(otherTexts || [])]);
    const named = new Map();
    for (const c of chars) { const k = bare(c.name); if (!named.has(k)) named.set(k, []); named.get(k).push(c); }
    const m = matcher([...named.keys()].map((k) => ({ key: k, forms: [k] })));
    const title = new RegExp(`^\\s+[${CAP}]`);
    const pairs = new Map();
    for (const c of chars) {
      if (!String(c.lore || "").trim()) continue;
      const found = new Map();
      for (const s of sentences(c.lore)) {
        const lead = leadOf(s.text);
        for (const hit of scan(s.text, m)) {
          const same = named.get(hit.key) || [];
          const who = same.find((x) => x.sect && x.sect === c.sect) || same[0];
          if (!who || who.id === c.id || same.some((x) => x.id === c.id)) continue;
          if (title.test(s.text.slice(hit.index + hit.text.length))) continue;
          const f = found.get(who.id) || { who, inside: 0, head: 0, quote: "" };
          if (hit.index <= lead) f.head++; else f.inside++;
          if (!f.quote) f.quote = clip(s.text);
          found.set(who.id, f);
        }
      }
      for (const f of found.values()) {
        if (!f.inside && common.has(bare(f.who.name).toLowerCase())) continue;
        const key = [c.id, f.who.id].sort().join("|");
        if (!pairs.has(key)) pairs.set(key, { a: key.split("|")[0], b: key.split("|")[1], says: [] });
        pairs.get(key).says.push({ by: c.id, of: f.who.id, quote: f.quote, count: f.inside + f.head });
      }
    }
    const ties = [...pairs.values()].map((t) => ({ ...t, mutual: t.says.length > 1 }));
    const by = new Map();
    for (const t of ties) for (const id of [t.a, t.b]) { if (!by.has(id)) by.set(id, []); by.get(id).push(t); }
    return { ties, by };
  }

  // Keep biography direction and citations. Only explicit pairs in a scene count.
  function mapTies(heroes, relationships) {
    const ids = new Set(heroes.map(h => h.id));
    const pairs = new Map(heroTies(heroes).ties.map(t => [t.a + "|" + t.b, { ...t, scenes: [] }]));
    for (const { id, form, title, a, b } of relationships) {
      if (!ids.has(a) || !ids.has(b) || a === b) continue;
      const [left, right] = [a, b].sort(), key = left + "|" + right;
      const pair = pairs.get(key) || { a: left, b: right, mutual: false, says: [], scenes: [] };
      const direct = form === "Local scene" || form === "Earlier event";
      if (!pair.scenes.some(x => x.id === id)) pair.scenes.push({ id, form, title, direct });
      pairs.set(key, pair);
    }
    return [...pairs.values()];
  }

  /** Everything written that the Lore tab reads: [{ kind, id, title, link, text }]. */
  function sourcesOf({ characters, sects, storymap, lines }) {
    const out = [];
    for (const s of sects || []) if (String(s.lore || "").trim()) out.push({ kind: "sect", id: s.key, title: `${s.name} (sect)`, link: `#/sects/${s.key}`, text: String(s.lore) });
    for (const c of characters || []) if (String(c.lore || "").trim()) out.push({ kind: "hero", id: c.id, title: String(c.name || c.id), link: `#/c/${c.id}`, text: String(c.lore) });
    const items = Object.values((storymap && (storymap.items || (storymap.doc && storymap.doc.items))) || {}).filter((i) => i && !i.del && String(i.text || "").trim());
    items.forEach((i, n) => out.push({ kind: "storymap", id: String(i.id || n), title: `Storymap: ${clip(String(i.text).trim().split("\n")[0], 28)}`, link: "#/map", text: String(i.text) }));
    const scenes = new Map();
    for (const l of lines || []) {
      if (!String(l.text || "").trim()) continue;
      const k = `${l.stage} ${l.phase}`;
      if (!scenes.has(k)) scenes.set(k, { kind: "narration", id: k, title: `Narration ${k}`, link: `#/scene/${encodeURIComponent(l.stage)}/${encodeURIComponent(l.phase)}`, text: "" });
      scenes.get(k).text += String(l.text) + "\n";
    }
    out.push(...scenes.values());
    return out;
  }

  // Words at the head of a sentence that are never a name's first word, and the headings a hero's lore is written under.
  const OPENERS = new Set(("A An And As At But By For From He Her His How I If In It Its My No Nor Not Now Of On One Or Our She So The Their Then There These They This Those To Was We "
    + "What When Where Whether Which While Who Why With Yet You Your After Before Since During Until Under Over Above Across Among Aboard Beside Between Beyond Within Without Throughout "
    + "Once Each Every Both Some Several Few Many Much More Most Only Even Still Also Perhaps Should Would Could Did Do Does Had Has Have Is Are Were Will Can May Might Must "
    + "Somewhere Wherever Whenever Far Near Here Early Late Shortly Soon Years Two Three Four Five Six Seven Eight Nine Ten").split(" "));
  const STOP = new Set(["I", "I'm", "I’m", "Past", "Present", "Intentions", "Future"]);

  /**
   * Reads the sources against the sheet. `entries` are the sheet's ({ id, name, kind, aliases, avoid }), `heroes` and
   * `sects` the names the vault knows already. Returns:
   *   said       Map(entry id -> [{ source, n, quotes }]): where each name (or another name it goes by) is said
   *   avoided    [{ id, form, source, quote }]: a name the sheet says not to use, still in use
   *   candidates [{ name, n, sources, quote, near }]: names in the lore that aren't on the sheet (near: a name it is
   *              spelled almost like, which may be the one meant)
   *   unsaid     [entry id]: on the sheet, nowhere in the lore
   */
  function report({ entries, sources, heroes, sects }) {
    const live = (entries || []).filter((e) => e && !e.removed);
    const known = matcher([
      ...live.map((e) => ({ key: "n:" + e.id, forms: [e.name, ...list(e.aliases)], plural: e.kind !== "figure" })),
      ...(heroes || []).map((h) => ({ key: "h:" + h.id, forms: [h.name] })),
      ...(sects || []).map((s) => ({ key: "s:" + s.key, forms: [s.name], plural: true })),
    ]);
    const avoid = matcher(live.filter((e) => list(e.avoid).length).map((e) => ({ key: e.id, forms: list(e.avoid), plural: true })));
    const common = commonWords((sources || []).map((s) => s.text));
    const said = new Map(), avoided = [], cand = new Map();
    const capRe = new RegExp(`(?<![${L}\\d])[${CAP}][${L}]*(?:['’][${L}]+)?(?:[ ][${CAP}][${L}]*(?:['’][${L}]+)?)*`, "g");
    (sources || []).forEach((src, si) => {
      for (const s of sentences(src.text)) {
        let rest = s.text;
        const blank = (h) => { rest = rest.slice(0, h.index) + "\u0001".repeat(h.text.length) + rest.slice(h.index + h.text.length); };
        for (const h of scan(s.text, avoid)) { avoided.push({ id: h.key, form: h.text, source: si, quote: clip(s.text) }); blank(h); }
        for (const h of scan(s.text, known)) {
          blank(h);
          if (!h.key.startsWith("n:")) continue;
          const id = h.key.slice(2);
          if (!said.has(id)) said.set(id, new Map());
          const at = said.get(id).get(si) || { source: si, n: 0, quotes: [] };
          at.n++;
          if (at.quotes.length < 3 && !at.quotes.includes(clip(s.text))) at.quotes.push(clip(s.text));
          said.get(id).set(si, at);
        }
        // What is left with a capital: a name the sheet doesn't have, unless it only heads the sentence. A word that
        // is a line by itself (one of a list of names) is kept.
        const lead = leadOf(rest), alone = rest.slice(lead);
        capRe.lastIndex = 0;
        for (let m; (m = capRe.exec(rest)); ) {
          let words = m[0].split(" ").map((w) => w.replace(/['’]s$/, ""));
          if (rest[m.index + m[0].length] === " " && rest[m.index + m[0].length + 1] === "\u0001") words.pop(); // a title before a name: King Polarus
          if (m.index <= lead && words.length && ((words.length === 1 && m[0] !== alone) || OPENERS.has(words[0]) || common.has(words[0].toLowerCase()))) words.shift();
          words = words.filter((w) => !STOP.has(w));
          const name = words.join(" ");
          if (name.length < 3 || (words.length === 1 && OPENERS.has(name))) continue;
          const c = cand.get(name) || { name, n: 0, sources: new Set(), quote: clip(s.text) };
          c.n++; c.sources.add(si);
          cand.set(name, c);
        }
      }
    });
    // A name spelled almost like one the vault knows may be that one, misspelled.
    const singles = [...new Set(known.alts.map((a) => a.form).filter((f) => !f.includes(" ") && f.length >= 4))];
    const candidates = [...cand.values()].map((c) => {
      let near = "";
      if (!c.name.includes(" ") && c.name.length >= 4) {
        const reach = c.name.length >= 7 ? 2 : 1;
        near = singles.find((f) => f[0] === c.name[0] && f !== c.name && Math.abs(f.length - c.name.length) <= reach && distance(f, c.name) <= reach) || "";
      }
      return { name: c.name, n: c.n, sources: [...c.sources], quote: c.quote, near };
    }).sort((a, b) => !!b.near - !!a.near || b.n - a.n || a.name.localeCompare(b.name));
    const unsaid = live.filter((e) => e.kind !== "ignore" && !said.has(e.id)).map((e) => e.id);
    return { said: new Map([...said].map(([id, by]) => [id, [...by.values()].sort((a, b) => b.n - a.n)])), avoided, candidates, unsaid };
  }

  // ---- the timeline ------------------------------------------------------------------------------------------------

  const UNIT_DAYS = { day: 1, week: 7, month: 30.44, year: 365.25 };
  /** When an event happened, from the sheet's words ("centre", "6 days before", "about 3 years after"); null when it isn't placed. */
  function when(text) {
    const t = String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (t === "centre" || t === "center") return { centre: true, about: false, amount: 0, unit: "day", side: "", days: 0 };
    const m = /^(about )?(\d+(?:\.\d+)?) (day|week|month|year)s? (before|after)$/.exec(t);
    if (!m) return null;
    const amount = Number(m[2]);
    return { centre: false, about: !!m[1], amount, unit: m[3], side: m[4], days: (m[4] === "before" ? -1 : 1) * amount * UNIT_DAYS[m[3]] };
  }
  /** The sheet's words for a time. */
  const whenText = (w) => (!w ? "" : w.centre ? "centre" : `${w.about ? "about " : ""}${w.amount} ${w.unit}${w.amount === 1 ? "" : "s"} ${w.side}`);
  /**
   * Where a time sits along the timeline: 0 at the centre, and the same step for every tenfold of days, so that six
   * days and a century can both be told from the centre and from one another.
   */
  const timeX = (days) => Math.sign(days) * Math.log10(1 + Math.abs(days));

  /**
   * The timeline of the sheet's events: the centre, every event that says when it was (earliest first, with the heroes
   * it is tagged with), a thread for each hero in more than one of them (its events in order), and the events not
   * placed yet. `heroes` are the vault's ({ id, name, element }).
   */
  function timeline(entries, heroes) {
    const byName = new Map((heroes || []).map((h) => [bare(h.name).toLowerCase(), h]));
    const events = [], unplaced = [];
    for (const e of entries || []) {
      if (!e || e.removed || e.kind !== "event") continue;
      const w = when(e.when);
      if (!w) { unplaced.push(e); continue; }
      const cast = [...new Set(list(e.tags).map((t) => byName.get(bare(t).toLowerCase())).filter(Boolean))];
      events.push({ id: e.id, name: e.name, when: w, days: w.days, x: timeX(w.days), heroes: cast });
    }
    events.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
    const centre = events.find((e) => e.when.centre) || null;
    const seen = new Map();
    for (const e of events) for (const h of e.heroes) { if (!seen.has(h)) seen.set(h, []); seen.get(h).push(e); }
    const threads = [...seen].filter(([, evs]) => evs.length > 1).map(([hero, evs]) => ({ hero, events: evs }));
    return { centre, events, threads, unplaced };
  }

  const api = { bare, list, matcher, scan, sentences, commonWords, distance, heroTies, mapTies, sourcesOf, report, when, whenText, timeX, timeline };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Lore = api;
})(typeof window !== "undefined" ? window : globalThis);
