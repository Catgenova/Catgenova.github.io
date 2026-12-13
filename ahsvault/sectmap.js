// AH Vault sect map: every sect as a light on a dark field, pulled toward the race it is filed under (the Roadmap's
// races) and toward the elements its heroes are, with a line between two sects whenever heroes of both stand or speak
// in the same narration scene. Each sect's heroes circle it, coloured by element. Nothing is stored: the map is drawn
// from the characters, the Roadmap's races and the Narration tab as they are when the page opens.
//
// Drag the field to move it, the wheel (or two fingers) to zoom, a light to pull it about; tap one for what ties it.
(function () {
  "use strict";
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
  const ELEMENT_COLOR = { fire: "#e8683f", wind: "#45c08e", water: "#5aa0ee", dark: "#a07be8", light: "#e6bf47" };
  const RACE_COLORS = ["#ff7a90", "#5fd0c8", "#f0a35a", "#8fb4ff", "#c9e06a", "#e58cf0", "#6fe0a0", "#ffd36b", "#9aa7ff", "#f08a6a", "#7fd4f0", "#d0b090"];
  const NO_RACE = "No race yet";
  const keyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const still = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let V, root = null, canvas = null, ctx = null, raf = 0, resizer = null;
  let nodes = [], ties = [], heroes = [], dust = [], scenes = [];
  let show = { race: true, element: true, narration: true };
  let view = { x: 0, y: 0, k: 1 }, size = { w: 0, h: 0 }, heat = 1, picked = null, hover = null, t0 = 0;
  const pointers = new Map();
  let drag = null; // { node } | { pan: true } | { pinch: distance }

  // ---- the graph ---------------------------------------------------------------------------------------------------

  // The races stand on an oval the shape of the window, so a wide screen and a tall phone are both filled.
  let oval = { x: 560, y: 560 };

  function build(state, roadmap) {
    const wide = size.w / Math.max(1, size.h);
    oval = wide >= 1 ? { x: 520 * Math.min(1.7, Math.max(1, wide)), y: 520 } : { x: 520, y: 520 * Math.min(1.7, 1 / wide) };
    const known = (window.Roadmap && window.Roadmap.knownRace) || {};
    const filed = (roadmap && roadmap.races) || {};
    const bySect = new Map();
    for (const c of state.characters || []) {
      if (!c.sect) continue;
      const key = keyOf(c.sect);
      if (!bySect.has(key)) bySect.set(key, { key, name: c.sect, heroes: [] });
      bySect.get(key).heroes.push(c);
    }
    nodes = []; ties = []; heroes = []; scenes = [];
    const races = new Map(), elements = new Map();
    ELEMENTS.forEach((e, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / ELEMENTS.length;
      const n = { kind: "element", id: "element:" + e, name: e[0].toUpperCase() + e.slice(1), color: ELEMENT_COLOR[e], r: 13, ax: Math.cos(a) * oval.x * 0.27, ay: Math.sin(a) * oval.y * 0.27 };
      elements.set(e, n); nodes.push(n);
    });
    const sects = [...bySect.values()].sort((a, b) => a.name.localeCompare(b.name));
    const raceNames = [...new Set(sects.map((s) => filed[s.key] || known[s.key] || NO_RACE))].sort((a, b) => (a === NO_RACE) - (b === NO_RACE) || a.localeCompare(b));
    raceNames.forEach((name, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / raceNames.length;
      const n = { kind: "race", id: "race:" + name, name, color: name === NO_RACE ? "#8d929b" : RACE_COLORS[i % RACE_COLORS.length], r: 16, ax: Math.cos(a) * oval.x, ay: Math.sin(a) * oval.y };
      races.set(name, n); nodes.push(n);
    });
    const sectNode = new Map(), byName = new Map();
    for (const s of sects) {
      const race = races.get(filed[s.key] || known[s.key] || NO_RACE);
      const mix = {};
      for (const c of s.heroes) if (ELEMENT_COLOR[c.element]) mix[c.element] = (mix[c.element] || 0) + 1;
      const n = { kind: "sect", id: "sect:" + s.key, key: s.key, name: s.name, race, mix, list: s.heroes, color: race.color, r: 10, scenes: [] };
      n.x = race.ax * 0.7 + (Math.random() - 0.5) * 160; n.y = race.ay * 0.7 + (Math.random() - 0.5) * 160;
      sectNode.set(s.key, n); nodes.push(n);
      ties.push({ kind: "race", a: n, b: race, w: 1 });
      for (const e of Object.keys(mix)) ties.push({ kind: "element", a: n, b: elements.get(e), w: mix[e] / s.heroes.length });
      s.heroes.forEach((c, i) => {
        byName.set(String(c.name || "").toLowerCase(), n);
        heroes.push({ sect: n, c, color: ELEMENT_COLOR[c.element] || "#b9bdc6", orbit: 20 + (i % 3) * 7 + (Number(c.stars) || 1), angle: (i / s.heroes.length) * Math.PI * 2, speed: 0.12 + (i % 4) * 0.035 });
      });
    }
    for (const n of nodes) if (n.kind !== "sect") { n.x = n.ax; n.y = n.ay; }
    for (const n of nodes) { n.vx = 0; n.vy = 0; }

    // Narration: a scene ties every pair of sects with a hero standing in it or speaking in it.
    const lines = state.lines || [], pair = new Map();
    for (const sc of state.scenes || []) {
      const who = new Set(Object.values(sc.slots || {}).filter(Boolean));
      for (const l of lines) if (l.stage === sc.stage && l.phase === sc.phase && l.speaker) who.add(l.speaker);
      const there = [...new Set([...who].map((w) => byName.get(String(w).toLowerCase())).filter(Boolean))];
      const scene = { stage: sc.stage, phase: sc.phase, status: sc.status || "", sects: there };
      scenes.push(scene);
      for (const n of there) n.scenes.push(scene);
      for (let i = 0; i < there.length; i++) for (let j = i + 1; j < there.length; j++) {
        const id = [there[i].key, there[j].key].sort().join("|");
        if (!pair.has(id)) { const tie = { kind: "narration", a: there[i], b: there[j], w: 0, scenes: [] }; pair.set(id, tie); ties.push(tie); }
        pair.get(id).w++; pair.get(id).scenes.push(scene);
      }
    }
    dust = [];
    for (const tie of ties) {
      const count = tie.kind === "narration" ? 10 + 4 * Math.min(6, tie.w) : tie.kind === "race" ? 7 : Math.round(1 + 6 * tie.w);
      for (let i = 0; i < count; i++) dust.push({ tie, p: Math.random(), speed: (0.03 + Math.random() * 0.05) * (Math.random() < 0.5 ? 1 : -1), off: (Math.random() - 0.5) * 16, size: 0.6 + Math.random() * 1.2 });
    }
    heat = 1;
  }

  // ---- the pull between the lights -----------------------------------------------------------------------------------

  function step() {
    if (heat < 0.004) return;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        if (d2 > 250000) continue;
        const f = (11000 / d2) * heat, d = Math.sqrt(d2);
        a.vx -= (dx / d) * f; a.vy -= (dy / d) * f; b.vx += (dx / d) * f; b.vy += (dy / d) * f;
      }
    }
    for (const tie of ties) {
      if (!show[tie.kind]) continue;
      const rest = tie.kind === "race" ? 170 : tie.kind === "narration" ? 130 : 0;
      const k = (tie.kind === "race" ? 0.03 : tie.kind === "narration" ? 0.02 : 0.006 * tie.w) * heat;
      const dx = tie.b.x - tie.a.x, dy = tie.b.y - tie.a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - rest) * k;
      tie.a.vx += (dx / d) * f; tie.a.vy += (dy / d) * f; tie.b.vx -= (dx / d) * f; tie.b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      if (n.kind !== "sect") { n.vx += (n.ax - n.x) * 0.08 * heat; n.vy += (n.ay - n.y) * 0.08 * heat; }
      else { n.vx -= n.x * 0.0012 * heat; n.vy -= n.y * 0.0012 * heat; }
      if (drag && drag.node === n) { n.vx = 0; n.vy = 0; continue; }
      n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy;
    }
    heat *= 0.992;
  }

  // ---- drawing -----------------------------------------------------------------------------------------------------

  const sx = (x) => size.w / 2 + (x + view.x) * view.k, sy = (y) => size.h / 2 + (y + view.y) * view.k;
  const near = (n) => !picked || n === picked || ties.some((t) => show[t.kind] && ((t.a === picked && t.b === n) || (t.b === picked && t.a === n)));
  const TIE_COLOR = { race: null, element: null, narration: "#ffffff" };

  function glow(x, y, r, color, alpha) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = alpha; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  function draw(now) {
    const dt = Math.min(0.05, (now - t0) / 1000 || 0); t0 = now;
    const moving = !still();
    step();
    ctx.setTransform(devicePixelRatio || 1, 0, 0, devicePixelRatio || 1, 0, 0);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    ctx.fillStyle = "#07080b"; ctx.fillRect(0, 0, size.w, size.h);
    ctx.globalCompositeOperation = "lighter";

    for (const tie of ties) {
      if (!show[tie.kind]) continue;
      const lit = !picked || tie.a === picked || tie.b === picked;
      ctx.globalAlpha = (tie.kind === "narration" ? 0.55 : tie.kind === "race" ? 0.16 : 0.05 + 0.12 * tie.w) * (lit ? 1 : 0.15);
      ctx.strokeStyle = TIE_COLOR[tie.kind] || tie.b.color;
      ctx.lineWidth = tie.kind === "narration" ? Math.min(4, 1 + tie.w * 0.6) : 1;
      ctx.beginPath(); ctx.moveTo(sx(tie.a.x), sy(tie.a.y)); ctx.lineTo(sx(tie.b.x), sy(tie.b.y)); ctx.stroke();
    }
    for (const m of dust) {
      const tie = m.tie;
      if (!show[tie.kind]) continue;
      if (moving) { m.p += m.speed * dt; if (m.p > 1) m.p -= 1; if (m.p < 0) m.p += 1; }
      const dx = tie.b.x - tie.a.x, dy = tie.b.y - tie.a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      const bulge = Math.sin(m.p * Math.PI) * m.off;
      const x = tie.a.x + dx * m.p - (dy / d) * bulge, y = tie.a.y + dy * m.p + (dx / d) * bulge;
      ctx.globalAlpha = (tie.kind === "narration" ? 0.9 : 0.5) * (!picked || tie.a === picked || tie.b === picked ? 1 : 0.12);
      ctx.fillStyle = TIE_COLOR[tie.kind] || tie.b.color;
      const s = Math.max(0.7, m.size * Math.sqrt(view.k));
      ctx.fillRect(sx(x) - s / 2, sy(y) - s / 2, s, s);
    }
    for (const h of heroes) {
      if (moving) h.angle += h.speed * dt;
      const x = sx(h.sect.x + Math.cos(h.angle) * h.orbit), y = sy(h.sect.y + Math.sin(h.angle) * h.orbit * 0.8);
      ctx.globalAlpha = near(h.sect) ? 0.95 : 0.15; ctx.fillStyle = h.color;
      const s = Math.max(1.4, (1.2 + (Number(h.c.stars) || 1) * 0.35) * Math.sqrt(view.k));
      ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
      h.px = x; h.py = y;
    }
    for (const n of nodes) {
      const x = sx(n.x), y = sy(n.y), r = n.r * Math.sqrt(view.k), lit = near(n);
      glow(x, y, r * 3.2, n.color, lit ? 0.55 : 0.1);
      ctx.globalAlpha = lit ? 1 : 0.25; ctx.strokeStyle = n.color; ctx.lineWidth = n === picked || n === hover ? 2.5 : 1.5;
      ctx.beginPath();
      if (n.kind === "race") { ctx.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6); }
      else if (n.kind === "element") { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
      else ctx.arc(x, y, r * 0.75, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Names: on a short line leading away from the middle of the field, the way a chart is labelled.
    ctx.globalCompositeOperation = "source-over";
    ctx.textBaseline = "middle";
    const taken = [];
    for (const n of nodes.slice().sort((a, b) => (a.kind === "sect") - (b.kind === "sect") || (b === picked) - (a === picked))) {
      const lit = near(n);
      if (n.kind === "sect" && view.k < 0.45 && n !== picked && n !== hover) continue;
      const x = sx(n.x), y = sy(n.y), right = n.x >= 0, up = n.y < 0;
      const lead = n.kind === "sect" ? 16 : 22, ex = x + (right ? lead : -lead);
      const label = n.kind === "sect" ? n.name : n.name.toUpperCase();
      ctx.font = (n.kind === "sect" ? "600 12px " : "700 13px ") + "\"IBM Plex Mono\", ui-monospace, Menlo, monospace";
      const wide = ctx.measureText(label).width + 26, x0 = right ? ex : ex - wide;
      let ey = y + (up ? -lead : lead);
      // A name that would sit on another steps further out, a line at a time.
      for (let tries = 0; tries < 6 && taken.some((r) => x0 < r.x + r.w && x0 + wide > r.x && Math.abs(ey - r.y) < 14); tries++) ey += up ? -14 : 14;
      taken.push({ x: x0, y: ey, w: wide });
      ctx.globalAlpha = lit ? 0.7 : 0.15; ctx.strokeStyle = "#8d929b"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + (right ? 5 : -5), y + (up ? -5 : 5)); ctx.lineTo(ex, ey); ctx.lineTo(ex + (right ? 10 : -10), ey); ctx.stroke();
      ctx.textAlign = right ? "left" : "right";
      ctx.globalAlpha = lit ? 1 : 0.2;
      ctx.font = (n.kind === "sect" ? "600 12px " : "700 13px ") + "\"IBM Plex Mono\", ui-monospace, Menlo, monospace";
      ctx.fillStyle = n.kind === "sect" ? "#e4e6ea" : n.color;
      ctx.fillText(label, ex + (right ? 14 : -14), ey);
      if (n.kind === "sect" && (n === picked || n === hover || view.k >= 0.9)) {
        ctx.font = "10px \"IBM Plex Mono\", ui-monospace, Menlo, monospace"; ctx.fillStyle = n.race.color; ctx.globalAlpha = lit ? 0.85 : 0.2;
        ctx.fillText(n.race.name, ex + (right ? 14 : -14), ey + 13);
      }
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(draw);
  }

  // ---- the side panel ------------------------------------------------------------------------------------------------

  const sceneName = (s) => `${esc(s.stage)} ${esc(s.phase)}`;
  const sectLink = (n) => `<button class="link" data-pick="${esc(n.id)}">${esc(n.name)}</button>`;

  function panel() {
    const box = root && root.querySelector("#sgside");
    if (!box) return;
    const n = picked;
    if (!n) {
      const told = scenes.filter((s) => s.sects.length);
      const pairs = ties.filter((t) => t.kind === "narration").sort((a, b) => b.w - a.w);
      box.innerHTML = `<h3>The sects</h3>
        <p class="muted small">${nodes.filter((x) => x.kind === "sect").length} sects, ${heroes.length} heroes. A square is a race, a diamond an element, a ring a sect; the dots circling a sect are its heroes, in their element's colour.</p>
        <h3>Narration ties</h3>
        ${pairs.length ? pairs.map((t) => `<div class="small">${sectLink(t.a)} — ${sectLink(t.b)} <span class="muted">${t.w} scene${t.w === 1 ? "" : "s"}: ${t.scenes.map(sceneName).join(", ")}</span></div>`).join("")
          : `<p class="muted small">No two sects share a scene yet.</p>`}
        <p class="muted small">${scenes.length} scene${scenes.length === 1 ? "" : "s"} written in the Narration tab, ${told.length} with a sect's hero in ${told.length === 1 ? "it" : "them"}. A tie appears when heroes of two sects stand or speak in the same scene.</p>`;
      return;
    }
    if (n.kind === "sect") {
      const mine = ties.filter((t) => t.kind === "narration" && (t.a === n || t.b === n));
      const kin = nodes.filter((x) => x.kind === "sect" && x !== n && x.race === n.race);
      box.innerHTML = `<h3>${esc(n.name)} <a class="small" href="#/sects/${esc(n.key)}">open the sect</a></h3>
        <div class="small">Race: <button class="link" data-pick="${esc(n.race.id)}" style="color:${n.race.color}">${esc(n.race.name)}</button>${kin.length ? ` <span class="muted">with ${kin.map(sectLink).join(", ")}</span>` : ""}</div>
        <div class="sg-mix">${ELEMENTS.filter((e) => n.mix[e]).map((e) => `<span style="flex:${n.mix[e]};background:${ELEMENT_COLOR[e]}" title="${esc(e)}: ${n.mix[e]}">${esc(e)} ${n.mix[e]}</span>`).join("")}</div>
        <h3>Heroes</h3>
        <div class="small">${n.list.slice().sort((a, b) => (b.stars || 0) - (a.stars || 0) || String(a.name).localeCompare(b.name)).map((c) =>
          `<a href="#/c/${esc(c.id)}" style="color:${ELEMENT_COLOR[c.element] || "inherit"}">${esc(c.name)}</a> <span class="muted">${Number(c.stars) || "?"}★</span>`).join(" · ")}</div>
        <h3>In the narration</h3>
        ${n.scenes.length ? `<div class="small">Scenes: ${n.scenes.map(sceneName).join(", ")}</div>` : `<p class="muted small">None of its heroes is in a written scene yet.</p>`}
        ${mine.map((t) => `<div class="small">with ${sectLink(t.a === n ? t.b : t.a)} <span class="muted">${t.scenes.map(sceneName).join(", ")}</span></div>`).join("")}
        <p><button data-pick="">Back to all sects</button></p>`;
      return;
    }
    const members = nodes.filter((x) => x.kind === "sect" && (n.kind === "race" ? x.race === n : x.mix[n.name.toLowerCase()]));
    if (n.kind === "element") members.sort((a, b) => b.mix[n.name.toLowerCase()] - a.mix[n.name.toLowerCase()]);
    box.innerHTML = `<h3 style="color:${n.color}">${esc(n.name)}</h3>
      <p class="muted small">${n.kind === "race" ? `${members.length} sect${members.length === 1 ? "" : "s"} filed under this race (the Roadmap tab files them).` : `Sects with ${esc(n.name.toLowerCase())} heroes, most first.`}</p>
      ${members.map((m) => `<div class="small">${sectLink(m)}${n.kind === "element" ? ` <span class="muted">${m.mix[n.name.toLowerCase()]} of ${m.list.length}</span>` : ""}</div>`).join("")}
      <p><button data-pick="">Back to all sects</button></p>`;
  }

  // ---- hands ---------------------------------------------------------------------------------------------------------

  function hit(px, py) {
    let best = null, bd = 22 * 22;
    for (const n of nodes) {
      const dx = sx(n.x) - px, dy = sy(n.y) - py, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function pick(n) { picked = n || null; panel(); }
  function flyTo(n) { view.x = -n.x; view.y = -n.y; view.k = Math.max(view.k, 1.1); pick(n); }

  function down(e) {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e); pointers.set(e.pointerId, p);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; drag = { pinch: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; return; }
    const n = hit(p.x, p.y);
    drag = n ? { node: n, moved: false, from: p } : { pan: true, moved: false, from: p };
  }
  function move(e) {
    const p = at(e), was = pointers.get(e.pointerId);
    if (!was) { const n = hit(p.x, p.y); if (n !== hover) { hover = n; canvas.style.cursor = n ? "pointer" : "grab"; } return; }
    pointers.set(e.pointerId, p);
    if (!drag) return;
    if (drag.pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      view.k = Math.min(4, Math.max(0.25, view.k * (d / drag.pinch))); drag.pinch = d; return;
    }
    const dx = p.x - was.x, dy = p.y - was.y;
    if (Math.hypot(p.x - drag.from.x, p.y - drag.from.y) > 4) drag.moved = true;
    if (drag.node) { drag.node.x += dx / view.k; drag.node.y += dy / view.k; if (drag.node.kind !== "sect") { drag.node.ax = drag.node.x; drag.node.ay = drag.node.y; } heat = Math.max(heat, 0.5); }
    else if (drag.pan) { view.x += dx / view.k; view.y += dy / view.k; }
  }
  function up(e) {
    pointers.delete(e.pointerId);
    if (drag && !drag.moved && !drag.pinch) pick(drag.node || null);
    if (!pointers.size) drag = null;
  }
  function wheel(e) {
    e.preventDefault();
    const p = at(e), k = Math.min(4, Math.max(0.25, view.k * Math.exp(-e.deltaY * 0.0015)));
    // Keep the point under the cursor where it is.
    view.x += (p.x - size.w / 2) / k - (p.x - size.w / 2) / view.k; view.y += (p.y - size.h / 2) / k - (p.y - size.h / 2) / view.k;
    view.k = k;
  }

  function fit() {
    if (!canvas) return;
    const r = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    size = { w: Math.max(200, r.width), h: Math.max(200, r.height) };
    canvas.width = Math.round(size.w * dpr); canvas.height = Math.round(size.h * dpr);
  }
  function home() { view = { x: 0, y: 0, k: Math.min(1.2, size.w / (oval.x * 2 + 260), size.h / (oval.y * 2 + 120)) }; }

  // ---- the page ------------------------------------------------------------------------------------------------------

  async function mount(el) {
    unmount();
    V = window.Vault; root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Drawing the sects…</p>`;
    let state, roadmap;
    try { [state, roadmap] = await Promise.all([V.load(), V.api("/api/roadmap").catch(() => ({ races: {} }))]); }
    catch (e) { if (root) root.innerHTML = `<div class="panel center pad">Couldn't draw the sects: ${esc(e.message)}</div>`; return; }
    if (root !== el) return;
    root.innerHTML = `<div class="sg">
      <div class="sg-bar">
        <b>Sect map</b>
        <label class="md-check"><input type="checkbox" data-show="race" checked> Race ties</label>
        <label class="md-check"><input type="checkbox" data-show="element" checked> Element ties</label>
        <label class="md-check"><input type="checkbox" data-show="narration" checked> Narration ties</label>
        <input id="sgfind" type="search" placeholder="Find a sect or a hero" aria-label="Find a sect or a hero" list="sgnames">
        <datalist id="sgnames"></datalist>
        <button id="sghome">Whole map</button>
      </div>
      <div class="sg-body"><canvas id="sgcanvas" aria-label="The sects, tied by race, element and narration"></canvas><aside id="sgside" class="sg-side"></aside></div>
    </div>`;
    canvas = root.querySelector("#sgcanvas"); ctx = canvas.getContext("2d");
    fit(); build(state, roadmap); home(); panel();
    root.querySelector("#sgnames").innerHTML = nodes.filter((n) => n.kind === "sect").map((n) => `<option value="${esc(n.name)}">`).join("") + heroes.map((h) => `<option value="${esc(h.c.name)}">`).join("");
    canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    resizer = () => fit(); window.addEventListener("resize", resizer);
    root.addEventListener("change", (e) => {
      const key = e.target.dataset && e.target.dataset.show;
      if (key) { show[key] = e.target.checked; heat = 1; }
      if (e.target.id === "sgfind") find(e.target.value);
    });
    root.addEventListener("click", (e) => {
      if (e.target.id === "sghome") { home(); pick(null); return; }
      const b = e.target.closest("[data-pick]");
      if (!b) return;
      const n = nodes.find((x) => x.id === b.dataset.pick);
      if (n) flyTo(n); else pick(null);
    });
    t0 = performance.now();
    raf = requestAnimationFrame(draw);
  }

  function find(text) {
    const q = String(text || "").trim().toLowerCase();
    if (!q) return;
    const sect = nodes.find((n) => n.kind === "sect" && n.name.toLowerCase() === q) || nodes.find((n) => n.kind === "sect" && n.name.toLowerCase().startsWith(q));
    const hero = sect ? null : heroes.find((h) => String(h.c.name).toLowerCase() === q) || heroes.find((h) => String(h.c.name).toLowerCase().startsWith(q));
    if (sect || hero) flyTo(sect || hero.sect); else V.toast("No sect or hero by that name.", true);
  }

  function unmount() {
    if (raf) cancelAnimationFrame(raf);
    if (resizer) window.removeEventListener("resize", resizer);
    raf = 0; resizer = null; root = null; canvas = null; ctx = null; picked = null; hover = null; drag = null; pointers.clear();
    show = { race: true, element: true, narration: true };
  }

  window.SectMap = { mount, unmount };
})();
