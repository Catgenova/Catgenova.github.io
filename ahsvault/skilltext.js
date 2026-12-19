// How the game says a skill: the simple line players read first (plain words, no
// numbers), the details (one line per effect, in numbers) and the keywords. A
// line-for-line port of the Unity rules (Rules/Combat/KitText.cs, KitSimple.cs,
// Keywords.cs, SkillFlavor.cs) over the game's own tables (skilltext-data.js,
// generated there). Tools/export-skill-text.sh in the Unity project regenerates
// the tables and fails if anything here says a skill differently from the game.
(function () {
  const D = (typeof window !== "undefined" && window.SkillTextData) || (typeof require === "function" ? require("./skilltext-data.js") : null);
  if (!D) return;
  const VERSION = D.version;

  const api = (function () {
  // ------------------------------------------------------------ the game's way of saying a skill
  // A line-for-line port of the Unity rules (Rules/Combat/KitText.cs, KitSimple.cs,
  // Keywords.cs, SkillFlavor.cs). Change the wording in the game, then re-export.
  const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const num = (v) => (v % 1 === 0 ? String(v) : String(Number(v.toFixed(1))));
  const number = (t) => (t === null || t === undefined || t === "" ? null : typeof t === "number" ? t : isFinite(Number(t)) ? Number(t) : null);
  const def = (attr, key) => (has(D.attrs, attr) && has(D.attrs[attr].def, key) ? D.attrs[attr].def[key] : 0);
  const param = (e, key, fallback) => { const v = has(e.params, key) ? number(e.params[key]) : null; return v === null ? (fallback === undefined ? def(e.attr, key) : fallback) : v; };
  const chanceOf = (e) => { const v = number(e.chance); return v === null ? 100 : v; };
  const cap = (s) => (s && /[a-z]/.test(s[0]) ? s[0].toUpperCase() + s.slice(1) : s);
  const all = (s, from, to) => s.split(from).join(to);
  const resName = (kit, id) => { const r = ((kit && kit.resources) || []).find((x) => x.id === id); return r && r.name ? r.name : id || "resource"; };

  // ---- keywords
  const byForm = new Map(), byLoose = new Map();
  for (const w of D.keywords) for (const f of w.forms) { byForm.set(f, w); if (!byLoose.has(f.toLowerCase())) byLoose.set(f.toLowerCase(), w); }
  const find = (form) => (!form ? null : byForm.get(form) || byLoose.get(form.toLowerCase()) || null);
  const MARK = /\[([^\[\]]+)\]/g;
  const mark = (raw, term) => String(raw || "").replace(MARK, (m, w) => (term && find(w) ? term(w, find(w)) : w));
  const wordsIn = (raw) => { const out = []; for (const m of String(raw || "").matchAll(MARK)) { const w = find(m[1]); if (w && !out.includes(w)) out.push(w); } return out; };

  // ---- the details: one effect in numbers
  const plurals = (text) => (!text || !text.includes("(s)") ? text
    : all(text.replace(/(\d+(?:\.\d+)?)((?:<\/color>)?) ((?:[A-Za-z]+ )?[A-Za-z]+)\(s\)/g, (m, n, c, w) => `${n}${c} ${w}${n === "1" ? "" : "s"}`), "(s)", "s"));
  const SCALE = { def: "DEF damage", hp: "max-HP damage", heal: "max HP healed", healAtk: "ATK healed", shield: "max HP shield", targetHp: "of target max HP", meter: "turn meter" };
  function effect(e, kit) {
    let text = has(D.phrase, e.attr) ? D.phrase[e.attr] : String(e.attr);
    const a = has(D.attrs, e.attr) ? D.attrs[e.attr] : null;
    const counts = (c) => (c == null ? "thing" : c.startsWith("res:") ? resName(kit, c.slice(4)) : has(D.countWord, c) ? mark(D.countWord[c]) : all(c, "-", " "));
    if (e.attr === "perCount") text = all(text, "{count}", counts(e.count));
    text = all(text, "{res}", resName(kit, e.res));
    text = text.replace(/\{([a-z]+)\}/g, (m, key) => (key !== "scale" && ((a && has(a.def, key)) || has(e.params, key)) ? num(param(e, key)) : m));
    text = all(text, "{scale}", has(SCALE, e.scale) ? SCALE[e.scale] : "ATK damage");
    text = plurals(text);
    if (D.capped.includes(e.attr) && param(e, "limit", 0) > 0) text += ` (this kind can add up to ${num(param(e, "limit", 0))}%)`;
    if (a && a.chance && chanceOf(e) < 100) text += ` (${num(chanceOf(e))}% chance)`;
    const target = e.target === undefined ? "enemy" : e.target;
    let who = !(a && a.cat === "stat") && target != null && target !== "self" && has(D.target, target) ? D.target[target] : null;
    const cond = e.condition == null ? "always" : e.condition;
    let when = null;
    if (cond.startsWith("on:")) when = has(D.trigger, cond.slice(3)) ? D.trigger[cond.slice(3)] : cond;
    else if (cond.startsWith("ally:")) text += " while a named ally fights alongside";
    else if (cond !== "always") text += " " + (has(D.condition, cond) ? D.condition[cond] : "if " + all(cond, "-", " "));
    const head = who === null ? null : /^([A-Za-z][a-z']+(?: [A-Za-z][a-z']+)?): /.exec(text);
    if (head && (find(head[1]) || D.named.includes(head[1].toLowerCase()))) { text = `${head[1]} on ${who}: ${text.slice(head[0].length)}`; who = null; }
    if (when !== null && who !== null) return `${when}, ${who}: ${text}`;
    if (when !== null) return `${when}: ${text}`;
    return who !== null ? `${cap(who)}: ${text}` : cap(text);
  }
  function merge(lines) {
    const count = new Map();
    for (const l of lines) count.set(l, (count.get(l) || 0) + 1);
    return [...count].map(([l, n]) => (n > 1 ? `${l}, ${n} times` : l));
  }
  const effectsOf = (part) => ((part && part.effects) || []).filter((e) => !e.locked);
  const lines = (part, kit) => merge(effectsOf(part).map((e) => effect(e, kit)));

  // ---- the simple line
  const blank = (s) => s == null || !String(s).trim();
  const isPlainStats = (part) => { const ef = effectsOf(part); return ef.length > 0 && blank(part.simple) && ef.every((e) => D.plainStats.includes(e.attr)); };
  const TIMES = ["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const third = (phrase) => {
    const start = phrase.startsWith("[") ? 1 : 0;
    let end = start;
    while (end < phrase.length && /[A-Za-z]/.test(phrase[end])) end++;
    const verb = phrase.slice(start, end);
    if (!verb) return phrase;
    const low = verb.toLowerCase();
    const t = low === "be" ? "is" : low === "have" ? "has"
      : /(s|sh|ch|x|z|o)$/.test(low) ? verb + "es"
      : low.endsWith("y") && low.length > 1 && !"aeiou".includes(low[low.length - 2]) ? verb.slice(0, -1) + "ies" : verb + "s";
    return phrase.slice(0, start) + t + phrase.slice(end);
  };
  const thirdPerson = (phrase) => phrase.split("^").map(third).join("");
  const upper = (s) => { const at = s.startsWith("[") ? 1 : 0; return s.length <= at || !/[a-z]/.test(s[at]) ? s : s.slice(0, at) + s[at].toUpperCase() + s.slice(at + 1); };
  const lower = (s) => (s.length > 1 && /[A-Z]/.test(s[0]) && (/[a-z]/.test(s[1]) || s[1] === " ") && !s.startsWith("I ") ? s[0].toLowerCase() + s.slice(1) : s);
  const tail = (c) => {
    const cond = c.condition == null ? "always" : c.condition;
    if (cond === "always") return "";
    if (cond.startsWith("ally:")) return " while a named ally fights alongside";
    return " " + (has(D.simpleCondition, cond) ? D.simpleCondition[cond] : has(D.condition, cond) ? D.condition[cond] : "if " + all(cond, "-", " "));
  };
  const led = (c, sentence) => {
    if (c.trigger === null) return upper(sentence);
    const when = (t) => (has(D.trigger, t) ? D.trigger[t] : "When " + all(t, "-", " "));
    const list = [when(c.trigger), ...(c.also || []).map(when)];
    const lead = list.length === 1 ? list[0]
      : list.every((w) => w.startsWith("When ")) ? "When " + list.slice(0, -1).map((w) => w.slice(5)).join(", ") + " or " + list[list.length - 1].slice(5)
      : list.slice(0, -1).join(", ") + " or " + lower(list[list.length - 1]);
    return lead + ", " + lower(sentence);
  };
  const counted = (e, kit) => (e.count == null ? "one" : e.count.startsWith("res:") ? resName(kit, e.count.slice(4)) : has(D.countWord, e.count) ? D.countWord[e.count] : all(e.count, "-", " "));
  const sig = (c) => `${c.attr}|${c.target}|${c.trigger === null ? "" : c.trigger}|${c.condition}|${c.chance}|${c.text}`;

  function simpleRaw(part, kit) {
    if (!part) return "";
    if (!blank(part.simple)) return String(part.simple).trim();
    const effects = effectsOf(part);
    if (effects.length === 0) return "A plain hit.";
    if (isPlainStats(part)) return merge(effects.map((e) => effect(e, kit))).join(", ");

    const clauses = [];
    const partTrigger = part.trigger == null ? "always-on" : part.trigger;
    const waits = partTrigger !== "always-on" && has(D.trigger, partTrigger);
    for (const e of effects) {
      const a = has(D.attrs, e.attr) ? D.attrs[e.attr] : null;
      let text = has(D.short, e.attr) ? D.short[e.attr] : "=" + effect(e, kit) + ".";
      if (e.attr === "perCount") text = e.scale === "heal" || e.scale === "healAtk" ? "heal more for each {count}" : e.scale === "shield" ? "shield more for each {count}"
        : e.scale === "meter" ? "give more [turn meter] for each {count}" : "hit harder for each {count}";
      text = all(all(text, "{res}", resName(kit, e.res)), "{count}", counted(e, kit));
      let cond = e.condition == null ? "always" : e.condition, trigger = null;
      if (cond.startsWith("on:")) { trigger = cond.slice(3); cond = "always"; }
      const c = { attr: e.attr, text, target: e.target == null ? "enemy" : e.target, trigger, condition: cond, also: null, times: 1,
        chance: !!(a && a.chance && chanceOf(e) < 100), own: text.startsWith("="), damage: !!a && a.cat === "damage", rider: !!a && a.cat === "rider",
        aims: text.includes("{t}") || text.includes("{ts}"), closes: text.includes(":") || text.includes(";") || text.includes(","),
        solo: text.includes("^") || text.includes(" and ") };
      c.signature = sig(c);
      const same = clauses.find((x) => x.signature === c.signature);
      const bare = (x) => (x.trigger === null ? x.signature : all(x.signature, "|" + x.trigger + "|", "||"));
      const twin = same || c.trigger === null ? null : clauses.find((x) => (x.trigger !== null || waits) && bare(x) === bare(c));
      if (same) same.times++;
      else if (twin) { if (twin.trigger === null) { twin.trigger = part.trigger; twin.signature = all(twin.signature, "||", "|" + part.trigger + "|"); } (twin.also = twin.also || []).push(c.trigger); }
      else clauses.push(c);
    }
    const volley = clauses.some((c) => c.damage && c.times > 1);
    for (let i = 0; i < clauses.length; i++) {
      if (!clauses[i].rider || clauses[i].own) continue;
      let hit = i;
      while (hit < clauses.length && clauses[hit].rider && !clauses[hit].own) hit++;
      if (hit < clauses.length && clauses[hit].damage) { const blow = clauses[hit]; clauses.splice(hit, 1); clauses.splice(i, 0, blow); }
      i = hit;
    }

    const sentences = [];
    let spoken = null;
    for (let i = 0; i < clauses.length;) {
      const first = clauses[i];
      if (first.own) { sentences.push(led(first, first.text.slice(1).replace(/\.+$/, "") + tail(first) + ".")); spoken = null; i++; continue; }
      const run = [first];
      let target = first.aims ? first.target : null, j = i + 1;
      while (j < clauses.length && run.length < 3 && !run[run.length - 1].closes) {
        const next = clauses[j];
        if (next.own || next.trigger !== first.trigger || next.also !== null || first.also !== null) break;
        if (next.solo || run[run.length - 1].solo) break;
        if (next.aims && target !== null && next.target !== target) break;
        if (next.aims && target === null) target = next.target;
        run.push(next); j++;
      }
      const parts = [];
      let named = target !== null && target === spoken && target !== "self", last = null;
      for (const c of run) {
        const shared = last === null || last.chance !== c.chance || last.condition !== "always" || last.times > 1 || c.times > 1 || last.closes ? null
          : D.joins.find((p) => last.text.startsWith(p) && c.text.startsWith(p)) || null;
        if (shared !== null) { parts[parts.length - 1] += " and " + all(c.text.slice(shared.length), "^", "") + tail(c); last = c; continue; }
        const grows = c.attr !== "perCount" || last === null || last.closes || last.times > 1 ? null
          : c.text.startsWith("hit harder ") && last.damage ? "hit "
          : c.text.startsWith("heal more ") && last.text.startsWith("heal ") ? "heal "
          : c.text.startsWith("shield more ") && last.text.startsWith("shield ") ? "shield " : null;
        if (grows !== null) { parts[parts.length - 1] += ", " + c.text.slice(grows.length) + tail(c); last = c; continue; }
        last = c;
        let words = c.chance ? "may " + all(c.text, "^", "") : thirdPerson(c.text);
        if (c.aims) {
          const w = c.target === "self" ? { noun: "itself", many: false } : has(D.whom, c.target) ? D.whom[c.target] : { noun: has(D.target, c.target) ? D.target[c.target] : "its target", many: false };
          const who = c.target === "self" ? "itself" : named ? (w.many ? "them" : "it") : w.noun;
          const whose = c.target === "self" ? "its own" : named ? (w.many ? "their" : "its") : w.noun + (w.noun.endsWith("s") ? "'" : "'s");
          words = all(all(words, "{ts}", whose), "{t}", who);
          named = true;
        }
        if (c.times > 1) words += c.damage || !volley ? " " + (c.times < TIMES.length ? TIMES[c.times] : String(c.times)) + " times" : " each time";
        parts.push(words + tail(c));
      }
      const sentence = parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
      sentences.push(led(first, sentence + "."));
      if (target !== null) spoken = target;
      i = j;
    }
    if (partTrigger !== "always-on" && sentences.length > 0 && clauses[0].trigger === null && has(D.trigger, partTrigger))
      sentences[0] = D.trigger[partTrigger] + ", " + lower(sentences[0]);
    return sentences.join(" ");
  }
  const simple = (part, kit, term) => mark(simpleRaw(part, kit), term);
  function keywordsOf(part, kit) {
    let raw = simpleRaw(part, kit);
    for (const e of effectsOf(part)) {
      if (has(D.short, e.attr)) raw += " " + D.short[e.attr];
      if (has(D.simpleCondition, e.condition)) raw += " " + D.simpleCondition[e.condition];
      if (e.attr === "perCount" && has(D.countWord, e.count)) raw += " " + D.countWord[e.count];
    }
    return wordsIn(raw);
  }

  // ---- a part's own details text (its flavor), variables filled from the part at its level (every effect kept)
  function flavor(template, part, kit, show) {
    show = show || num;
    const effects = (part && part.effects) || [];
    return plurals(String(template).replace(/\{([A-Za-z0-9_]+)(?:\.([A-Za-z]+))?\}/g, (m, head, key) => {
      if (head === "cooldown" && !key) return part && part.cooldown !== undefined ? show(Math.max(0, Number(part.cooldown) || 0)) : m;
      if (/^\d+$/.test(head)) {
        const e = effects[Number(head) - 1];
        if (!e) return m;
        if (!key) return effect(e, kit);
        if (key === "chance") return show(chanceOf(e));
        return (has(D.attrs, e.attr) && has(D.attrs[e.attr].def, key)) || has(e.params, key) ? show(param(e, key)) : m;
      }
      const r = ((kit && kit.resources) || []).find((x) => x.id === head);
      if (!r) return m;
      if (!key) return r.name || r.id;
      return key === "max" || key === "gain" || key === "loss" ? show(Number(r[key]) || 0) : key === "start" ? show(Number(r.start) || 0) : m;
    }));
  }

  return { VERSION, effect, lines, merge, plurals, simple, simpleRaw, keywordsOf, isPlainStats, flavor, mark, find, keywords: D.keywords };
  })();
  if (typeof window !== "undefined") window.SkillText = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
