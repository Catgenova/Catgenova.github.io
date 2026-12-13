// AH Vault mindmap: every sect as a light in a dark space you can move through, the whole of it turning very slowly.
// A sect is pulled toward the race it is filed under (the Roadmap's races) and toward the elements its heroes are, and
// a white line joins two sects whenever heroes of both stand or speak in the same narration scene. Each sect's heroes
// circle it, coloured by element. Nothing is stored: the map is drawn from the characters, the Roadmap's races and the
// Narration tab as they are when the page opens.
//
// Drag to look around, the wheel (or two fingers) to move in and out, W A S D or the arrows to fly, Q and E to rise
// and sink, shift-drag (or the right button) to slide; tap a light for what ties it.
(function () {
  "use strict";
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
  const ELEMENT_COLOR = { fire: "#e8683f", wind: "#45c08e", water: "#5aa0ee", dark: "#a07be8", light: "#e6bf47" };
  const RACE_COLORS = ["#ff7a90", "#5fd0c8", "#f0a35a", "#8fb4ff", "#c9e06a", "#e58cf0", "#6fe0a0", "#ffd36b", "#9aa7ff", "#f08a6a", "#7fd4f0", "#d0b090"];
  const NO_RACE = "No race yet";
  const R = 520;            // the races stand on a ball this big; the elements on a small one inside it
  const NAMES_FROM = 430;   // a hero this near the eye is named
  const TURN = 0.035;       // radians a second: once round in about three minutes
  const FONT = "\"IBM Plex Mono\", ui-monospace, Menlo, monospace";
  const keyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const still = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  let V, root = null, canvas = null, ctx = null, raf = 0, resizer = null, keyDown = null, keyUp = null;
  let nodes = [], ties = [], heroes = [], dust = [], stars = [], scenes = [];
  let show = { race: true, element: true, narration: true }, turning = true;
  let size = { w: 0, h: 0 }, heat = 1, picked = null, hover = null, t0 = 0;
  // The eye looks at `at` from `far` away, round it by `yaw` and above it by `pitch`. `to` is where a flight is heading.
  let cam = { at: { x: 0, y: 0, z: 0 }, yaw: 0.6, pitch: 0.28, far: 1250 }, to = null;
  let eye = null; // this frame's eye: position, the three directions, and the lens
  const pointers = new Map(), held = new Set();
  let drag = null;

  // ---- the graph ---------------------------------------------------------------------------------------------------

  // Points spread evenly over a ball.
  function onBall(i, n, r) {
    if (n === 1) return { x: 0, y: r, z: 0 };
    const y = 1 - (2 * (i + 0.5)) / n, ring = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    return { x: Math.cos(a) * ring * r, y: y * r, z: Math.sin(a) * ring * r };
  }
  const rnd = (r) => (Math.random() - 0.5) * r;

  function build(state, roadmap) {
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
      const p = onBall(i, ELEMENTS.length, R * 0.27);
      const n = { kind: "element", id: "element:" + e, name: e[0].toUpperCase() + e.slice(1), color: ELEMENT_COLOR[e], r: 13, ax: p.x, ay: p.y, az: p.z };
      elements.set(e, n); nodes.push(n);
    });
    const sects = [...bySect.values()].sort((a, b) => a.name.localeCompare(b.name));
    const raceNames = [...new Set(sects.map((s) => filed[s.key] || known[s.key] || NO_RACE))].sort((a, b) => (a === NO_RACE) - (b === NO_RACE) || a.localeCompare(b));
    raceNames.forEach((name, i) => {
      const p = onBall(i, raceNames.length, R);
      const n = { kind: "race", id: "race:" + name, name, color: name === NO_RACE ? "#8d929b" : RACE_COLORS[i % RACE_COLORS.length], r: 16, ax: p.x, ay: p.y, az: p.z };
      races.set(name, n); nodes.push(n);
    });
    const byName = new Map();
    for (const s of sects) {
      const race = races.get(filed[s.key] || known[s.key] || NO_RACE);
      const mix = {};
      for (const c of s.heroes) if (ELEMENT_COLOR[c.element]) mix[c.element] = (mix[c.element] || 0) + 1;
      const n = { kind: "sect", id: "sect:" + s.key, key: s.key, name: s.name, race, mix, list: s.heroes, color: race.color, r: 10, scenes: [] };
      n.x = race.ax * 0.7 + rnd(160); n.y = race.ay * 0.7 + rnd(160); n.z = race.az * 0.7 + rnd(160);
      nodes.push(n);
      ties.push({ kind: "race", a: n, b: race, w: 1 });
      for (const e of Object.keys(mix)) ties.push({ kind: "element", a: n, b: elements.get(e), w: mix[e] / s.heroes.length });
      s.heroes.forEach((c, i) => {
        byName.set(String(c.name || "").toLowerCase(), n);
        // Each hero circles in a ring of its own, tilted its own way.
        const tilt = Math.random() * Math.PI, lean = Math.random() * Math.PI * 2;
        heroes.push({ sect: n, c, color: ELEMENT_COLOR[c.element] || "#b9bdc6", orbit: 20 + (i % 3) * 7 + (Number(c.stars) || 1), angle: (i / s.heroes.length) * Math.PI * 2,
          speed: 0.12 + (i % 4) * 0.035, ct: Math.cos(tilt), st: Math.sin(tilt), cl: Math.cos(lean), sl: Math.sin(lean) });
      });
    }
    for (const n of nodes) { if (n.kind !== "sect") { n.x = n.ax; n.y = n.ay; n.z = n.az; } n.vx = 0; n.vy = 0; n.vz = 0; }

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
      for (let i = 0; i < count; i++) dust.push({ tie, p: Math.random(), speed: (0.03 + Math.random() * 0.05) * (Math.random() < 0.5 ? 1 : -1),
        ox: rnd(18), oy: rnd(18), oz: rnd(18), size: 0.6 + Math.random() * 1.2 });
    }
    // Far, faint motes that belong to nothing: they are what makes moving through the space read as moving.
    stars = [];
    for (let i = 0; i < 420; i++) {
      const p = onBall(i, 420, R * (0.5 + Math.random() * 2.6));
      stars.push({ x: p.x + rnd(120), y: p.y + rnd(120), z: p.z + rnd(120), a: 0.15 + Math.random() * 0.35 });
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
        let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1) { dx = rnd(1); dy = rnd(1); dz = rnd(1); d2 = 1; }
        if (d2 > 250000) continue;
        const d = Math.sqrt(d2), f = (11000 / d2) * heat / d;
        a.vx -= dx * f; a.vy -= dy * f; a.vz -= dz * f; b.vx += dx * f; b.vy += dy * f; b.vz += dz * f;
      }
    }
    for (const tie of ties) {
      if (!show[tie.kind]) continue;
      const rest = tie.kind === "race" ? 170 : tie.kind === "narration" ? 130 : 0;
      const k = (tie.kind === "race" ? 0.03 : tie.kind === "narration" ? 0.02 : 0.006 * tie.w) * heat;
      const dx = tie.b.x - tie.a.x, dy = tie.b.y - tie.a.y, dz = tie.b.z - tie.a.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, f = ((d - rest) * k) / d;
      tie.a.vx += dx * f; tie.a.vy += dy * f; tie.a.vz += dz * f; tie.b.vx -= dx * f; tie.b.vy -= dy * f; tie.b.vz -= dz * f;
    }
    for (const n of nodes) {
      if (n.kind !== "sect") { n.vx += (n.ax - n.x) * 0.08 * heat; n.vy += (n.ay - n.y) * 0.08 * heat; n.vz += (n.az - n.z) * 0.08 * heat; }
      else { n.vx -= n.x * 0.0012 * heat; n.vy -= n.y * 0.0012 * heat; n.vz -= n.z * 0.0012 * heat; }
      n.vx *= 0.82; n.vy *= 0.82; n.vz *= 0.82; n.x += n.vx; n.y += n.vy; n.z += n.vz;
    }
    heat *= 0.992;
  }

  // ---- the eye -------------------------------------------------------------------------------------------------------

  function look() {
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const back = { x: cp * sy, y: sp, z: cp * cy };
    const f = { x: -back.x, y: -back.y, z: -back.z }, r = { x: cy, y: 0, z: -sy };
    const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
    eye = { x: cam.at.x + back.x * cam.far, y: cam.at.y + back.y * cam.far, z: cam.at.z + back.z * cam.far, f, r, u, lens: 0.95 * Math.min(size.w, size.h) };
  }
  // A point in the space, as the eye has it: across, up and how far ahead (`d`; behind the eye when it is not positive).
  function seen(x, y, z) {
    const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
    return { a: dx * eye.r.x + dy * eye.r.y + dz * eye.r.z, b: dx * eye.u.x + dy * eye.u.y + dz * eye.u.z, d: dx * eye.f.x + dy * eye.f.y + dz * eye.f.z };
  }
  const NEAR = 12;
  const onScreen = (s) => ({ x: size.w / 2 + (eye.lens * s.a) / s.d, y: size.h / 2 - (eye.lens * s.b) / s.d, k: eye.lens / s.d, d: s.d });
  function place(x, y, z) { const s = seen(x, y, z); return s.d > NEAR ? onScreen(s) : null; }
  // Far things dim, so near and far can be told apart.
  const fog = (d) => clamp(760 / d, 0.14, 1);

  function line(a, b) {
    let p = seen(a.x, a.y, a.z), q = seen(b.x, b.y, b.z);
    if (p.d <= NEAR && q.d <= NEAR) return null;
    if (p.d <= NEAR || q.d <= NEAR) {
      // Cut the part behind the eye off.
      const hid = p.d <= NEAR ? p : q, vis = p.d <= NEAR ? q : p, t = (NEAR + 0.01 - hid.d) / (vis.d - hid.d);
      const cut = { a: hid.a + (vis.a - hid.a) * t, b: hid.b + (vis.b - hid.b) * t, d: NEAR + 0.01 };
      if (p.d <= NEAR) p = cut; else q = cut;
    }
    return [onScreen(p), onScreen(q)];
  }

  // ---- drawing -----------------------------------------------------------------------------------------------------

  const near = (n) => !picked || n === picked || ties.some((t) => show[t.kind] && ((t.a === picked && t.b === n) || (t.b === picked && t.a === n)));

  function glow(x, y, r, color, alpha) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = alpha; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  function fly(dt) {
    if (to) {
      const e = 1 - Math.exp(-dt * 3.2);
      cam.at.x += (to.x - cam.at.x) * e; cam.at.y += (to.y - cam.at.y) * e; cam.at.z += (to.z - cam.at.z) * e; cam.far += (to.far - cam.far) * e;
      if (Math.abs(to.far - cam.far) < 1 && Math.hypot(to.x - cam.at.x, to.y - cam.at.y, to.z - cam.at.z) < 1) to = null;
    }
    if (held.size && eye) {
      const go = (held.has("w") || held.has("arrowup") ? 1 : 0) - (held.has("s") || held.has("arrowdown") ? 1 : 0);
      const side = (held.has("d") || held.has("arrowright") ? 1 : 0) - (held.has("a") || held.has("arrowleft") ? 1 : 0);
      const rise = (held.has("e") ? 1 : 0) - (held.has("q") ? 1 : 0);
      if (go || side || rise) {
        const v = 320 * dt; to = null;
        cam.at.x += (eye.f.x * go + eye.r.x * side) * v; cam.at.y += (eye.f.y * go + eye.r.y * side + rise) * v; cam.at.z += (eye.f.z * go + eye.r.z * side) * v;
      }
    }
    if (turning && !drag && !still()) cam.yaw += TURN * dt;
  }

  function draw(now) {
    const dt = Math.min(0.05, (now - t0) / 1000 || 0); t0 = now;
    const moving = !still();
    step(); fly(dt); look();
    ctx.setTransform(devicePixelRatio || 1, 0, 0, devicePixelRatio || 1, 0, 0);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    ctx.fillStyle = "#07080b"; ctx.fillRect(0, 0, size.w, size.h);
    ctx.globalCompositeOperation = "lighter";

    ctx.fillStyle = "#aab4d0";
    for (const s of stars) {
      const p = place(s.x, s.y, s.z);
      if (!p) continue;
      const w = clamp(p.k * 1.6, 0.6, 2.4);
      ctx.globalAlpha = s.a * fog(p.d); ctx.fillRect(p.x - w / 2, p.y - w / 2, w, w);
    }
    for (const tie of ties) {
      if (!show[tie.kind]) continue;
      const seg = line(tie.a, tie.b);
      if (!seg) continue;
      const lit = !picked || tie.a === picked || tie.b === picked, haze = fog((seg[0].d + seg[1].d) / 2);
      ctx.globalAlpha = (tie.kind === "narration" ? 0.6 : tie.kind === "race" ? 0.2 : 0.06 + 0.14 * tie.w) * (lit ? 1 : 0.15) * haze;
      ctx.strokeStyle = tie.kind === "narration" ? "#ffffff" : tie.b.color;
      ctx.lineWidth = tie.kind === "narration" ? Math.min(4, 1 + tie.w * 0.6) : 1;
      ctx.beginPath(); ctx.moveTo(seg[0].x, seg[0].y); ctx.lineTo(seg[1].x, seg[1].y); ctx.stroke();
    }
    for (const m of dust) {
      const tie = m.tie;
      if (!show[tie.kind]) continue;
      if (moving) { m.p += m.speed * dt; if (m.p > 1) m.p -= 1; if (m.p < 0) m.p += 1; }
      const bulge = Math.sin(m.p * Math.PI);
      const p = place(tie.a.x + (tie.b.x - tie.a.x) * m.p + m.ox * bulge, tie.a.y + (tie.b.y - tie.a.y) * m.p + m.oy * bulge, tie.a.z + (tie.b.z - tie.a.z) * m.p + m.oz * bulge);
      if (!p) continue;
      ctx.globalAlpha = (tie.kind === "narration" ? 0.9 : 0.5) * (!picked || tie.a === picked || tie.b === picked ? 1 : 0.12) * fog(p.d);
      ctx.fillStyle = tie.kind === "narration" ? "#ffffff" : tie.b.color;
      const s = clamp(m.size * p.k * 1.3, 0.7, 5);
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    for (const h of heroes) {
      if (moving) h.angle += h.speed * dt;
      // A ring in the flat, tipped over by `tilt`, then swung round by `lean`.
      const ox = Math.cos(h.angle) * h.orbit, oz = Math.sin(h.angle) * h.orbit, ty = -oz * h.st, tz = oz * h.ct;
      const p = place(h.sect.x + ox * h.cl + tz * h.sl, h.sect.y + ty, h.sect.z - ox * h.sl + tz * h.cl);
      h.p = p;
      if (!p) continue;
      // A hero's dot grows with its stars: a five-star is about three times a one-star across.
      h.size = clamp((0.5 + (Number(h.c.stars) || 1) * 0.8) * p.k * 1.25, 1, 22);
      ctx.globalAlpha = (near(h.sect) ? 0.95 : 0.15) * fog(p.d); ctx.fillStyle = h.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, h.size, 0, Math.PI * 2); ctx.fill();
    }
    // Far lights first, so a near one is drawn over them.
    for (const n of nodes) n.p = place(n.x, n.y, n.z);
    const order = nodes.filter((n) => n.p).sort((a, b) => b.p.d - a.p.d);
    for (const n of order) {
      const { x, y } = n.p, r = clamp(n.r * n.p.k * 1.25, 2.5, 60), lit = near(n), haze = fog(n.p.d);
      glow(x, y, r * 3.2, n.color, (lit ? 0.55 : 0.1) * haze);
      ctx.globalAlpha = (lit ? 1 : 0.25) * haze; ctx.strokeStyle = n.color; ctx.lineWidth = n === picked || n === hover ? 2.5 : 1.5;
      ctx.beginPath();
      if (n.kind === "race") ctx.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
      else if (n.kind === "element") { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
      else ctx.arc(x, y, r * 0.75, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Names: on a short line leading away from the middle of the view, nearest first so they keep their place.
    ctx.globalCompositeOperation = "source-over";
    ctx.textBaseline = "middle";
    const taken = [];
    for (const n of order.slice().reverse().sort((a, b) => (b === picked) - (a === picked) || (a.kind === "sect") - (b.kind === "sect"))) {
      const lit = near(n), haze = fog(n.p.d);
      if (n.kind === "sect" && n.p.d > 1500 && n !== picked && n !== hover) continue;
      const { x, y } = n.p;
      if (x < -80 || x > size.w + 80 || y < -40 || y > size.h + 40) continue;
      const right = x >= size.w / 2, up = y < size.h / 2, r = clamp(n.r * n.p.k, 4, 40);
      const lead = r + 10, ex = x + (right ? lead : -lead);
      const label = n.kind === "sect" ? n.name : n.name.toUpperCase(), px = n.kind === "sect" ? clamp(11 * Math.sqrt(n.p.k * 1.3), 10, 18) : clamp(13 * Math.sqrt(n.p.k * 1.3), 12, 22);
      ctx.font = (n.kind === "sect" ? "600 " : "700 ") + px.toFixed(1) + "px " + FONT;
      const wide = ctx.measureText(label).width + 26, x0 = right ? ex : ex - wide;
      let ey = y + (up ? -lead : lead);
      for (let tries = 0; tries < 6 && taken.some((t) => x0 < t.x + t.w && x0 + wide > t.x && Math.abs(ey - t.y) < px + 3); tries++) ey += up ? -(px + 3) : px + 3;
      taken.push({ x: x0, y: ey, w: wide });
      ctx.globalAlpha = (lit ? 0.7 : 0.15) * haze; ctx.strokeStyle = "#8d929b"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + (right ? r * 0.6 : -r * 0.6), y + (up ? -r * 0.6 : r * 0.6)); ctx.lineTo(ex, ey); ctx.lineTo(ex + (right ? 10 : -10), ey); ctx.stroke();
      ctx.textAlign = right ? "left" : "right";
      ctx.globalAlpha = (lit ? 1 : 0.2) * Math.max(haze, n === picked || n === hover ? 1 : 0.35);
      ctx.fillStyle = n.kind === "sect" ? "#e4e6ea" : n.color;
      ctx.fillText(label, ex + (right ? 14 : -14), ey);
      if (n.kind === "sect" && (n === picked || n === hover || n.p.d < 520)) {
        ctx.font = (px * 0.82).toFixed(1) + "px " + FONT; ctx.fillStyle = n.race.color; ctx.globalAlpha = (lit ? 0.85 : 0.2) * haze;
        ctx.fillText(n.race.name, ex + (right ? 14 : -14), ey + px + 1);
      }
    }
    // Close to a sect, its heroes are named: fading in as you come near, and stepping round names already there.
    ctx.textAlign = "left";
    for (const h of heroes) {
      const p = h.p;
      if (!p || p.d > NAMES_FROM || p.x < -60 || p.x > size.w + 60 || p.y < -20 || p.y > size.h + 20) continue;
      const px = clamp(10 * Math.sqrt(p.k), 10, 15), label = String(h.c.name || "");
      ctx.font = "500 " + px.toFixed(1) + "px " + FONT;
      const wide = ctx.measureText(label).width + 8, x0 = p.x + h.size + 5;
      if (taken.some((t) => x0 < t.x + t.w && x0 + wide > t.x && Math.abs(p.y - t.y) < px + 1)) continue;
      taken.push({ x: x0, y: p.y, w: wide });
      ctx.globalAlpha = clamp((NAMES_FROM - p.d) / 110, 0, 1) * (near(h.sect) ? 0.95 : 0.25);
      ctx.fillStyle = "#07080b"; ctx.fillText(label, x0 + 1, p.y + 1);
      ctx.fillStyle = h.color; ctx.fillText(label, x0, p.y);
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
        <p class="muted small">${nodes.filter((x) => x.kind === "sect").length} sects, ${heroes.length} heroes. A square is a race, a diamond an element, a ring a sect; the dots circling a sect are its heroes, in their element's colour and bigger with each star. Come close to a sect and its heroes are named.</p>
        <p class="muted small">Drag to look around. The wheel, or two fingers, moves you in and out. <b>W A S D</b> or the arrows fly, <b>Q</b> and <b>E</b> sink and rise; shift-drag slides. Tap a light for what ties it.</p>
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
    let best = null, bd = Infinity;
    for (const n of nodes) {
      if (!n.p) continue;
      const reach = Math.max(18, n.r * n.p.k * 1.4), dx = n.p.x - px, dy = n.p.y - py;
      if (dx * dx + dy * dy > reach * reach) continue;
      if (n.p.d < bd) { bd = n.p.d; best = n; } // the nearest to the eye of those under the finger
    }
    return best;
  }
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function pick(n) { picked = n || null; panel(); }
  function flyTo(n) { to = { x: n.x, y: n.y, z: n.z, far: n.kind === "sect" ? 260 : 520 }; pick(n); }
  function home() { to = { x: 0, y: 0, z: 0, far: 1250 * Math.max(1, Math.min(1.5, size.h / Math.max(1, size.w))) }; }
  const slide = (dx, dy) => { const k = cam.far / eye.lens; to = null; cam.at.x += (-eye.r.x * dx + eye.u.x * dy) * k; cam.at.y += (-eye.r.y * dx + eye.u.y * dy) * k; cam.at.z += (-eye.r.z * dx + eye.u.z * dy) * k; };
  const reach = (k) => { to = null; cam.far = clamp(cam.far * k, 25, 5000); };

  function down(e) {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e); pointers.set(e.pointerId, p);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; drag = { pinch: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; return; }
    drag = { node: hit(p.x, p.y), slide: e.shiftKey || e.button === 2 || e.button === 1, moved: false, from: p };
  }
  function move(e) {
    const p = at(e), was = pointers.get(e.pointerId);
    if (!was) { const n = hit(p.x, p.y); if (n !== hover) { hover = n; canvas.style.cursor = n ? "pointer" : "grab"; } return; }
    pointers.set(e.pointerId, p);
    if (!drag || !eye) return;
    if (drag.pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      reach(drag.pinch / d); slide(mid.x - drag.mid.x, mid.y - drag.mid.y);
      drag.pinch = d; drag.mid = mid; return;
    }
    if (drag.pinch) return;
    const dx = p.x - was.x, dy = p.y - was.y;
    if (Math.hypot(p.x - drag.from.x, p.y - drag.from.y) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.slide) slide(dx, dy);
    else { cam.yaw -= dx * 0.006; cam.pitch = clamp(cam.pitch + dy * 0.006, -1.45, 1.45); }
  }
  function up(e) {
    pointers.delete(e.pointerId);
    if (drag && !drag.moved && !drag.pinch) { if (drag.node) flyTo(drag.node); else pick(null); }
    if (!pointers.size) drag = null;
  }
  function wheel(e) { e.preventDefault(); reach(Math.exp(e.deltaY * 0.0015)); }

  function fit() {
    if (!canvas) return;
    const r = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    size = { w: Math.max(200, r.width), h: Math.max(200, r.height) };
    canvas.width = Math.round(size.w * dpr); canvas.height = Math.round(size.h * dpr);
  }

  // ---- the page ------------------------------------------------------------------------------------------------------

  async function mount(el) {
    unmount();
    V = window.Vault; root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Lighting the sects…</p>`;
    let state, roadmap;
    try { [state, roadmap] = await Promise.all([V.load(), V.api("/api/roadmap").catch(() => ({ races: {} }))]); }
    catch (e) { if (root) root.innerHTML = `<div class="panel center pad">Couldn't draw the mindmap: ${esc(e.message)}</div>`; return; }
    if (root !== el) return;
    root.innerHTML = `<div class="sg">
      <div class="sg-bar">
        <b>Mindmap</b>
        <label class="md-check"><input type="checkbox" data-show="race" checked> Race ties</label>
        <label class="md-check"><input type="checkbox" data-show="element" checked> Element ties</label>
        <label class="md-check"><input type="checkbox" data-show="narration" checked> Narration ties</label>
        <label class="md-check"><input type="checkbox" id="sgturn" checked> Turning</label>
        <input id="sgfind" type="search" placeholder="Find a sect or a hero" aria-label="Find a sect or a hero" list="sgnames">
        <datalist id="sgnames"></datalist>
        <button id="sghome">Whole map</button>
      </div>
      <div class="sg-body"><canvas id="sgcanvas" tabindex="0" aria-label="The sects in a space you can move through, tied by race, element and narration"></canvas><aside id="sgside" class="sg-side"></aside></div>
    </div>`;
    canvas = root.querySelector("#sgcanvas"); ctx = canvas.getContext("2d");
    cam = { at: { x: 0, y: 0, z: 0 }, yaw: 0.6, pitch: 0.28, far: 2600 }; to = null; turning = true;
    fit(); build(state, roadmap); home(); panel();
    root.querySelector("#sgnames").innerHTML = nodes.filter((n) => n.kind === "sect").map((n) => `<option value="${esc(n.name)}">`).join("") + heroes.map((h) => `<option value="${esc(h.c.name)}">`).join("");
    canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    resizer = () => fit(); window.addEventListener("resize", resizer);
    // Flying keys, unless something is being typed.
    const KEYS = ["w", "a", "s", "d", "q", "e", "arrowup", "arrowdown", "arrowleft", "arrowright"];
    keyDown = (e) => {
      const k = e.key.toLowerCase(), box = e.target && e.target.tagName;
      if (!KEYS.includes(k) || e.ctrlKey || e.metaKey || e.altKey || box === "INPUT" || box === "TEXTAREA" || box === "SELECT") return;
      held.add(k); if (k.startsWith("arrow")) e.preventDefault();
    };
    keyUp = (e) => held.delete(e.key.toLowerCase());
    window.addEventListener("keydown", keyDown); window.addEventListener("keyup", keyUp);
    root.addEventListener("change", (e) => {
      const key = e.target.dataset && e.target.dataset.show;
      if (key) { show[key] = e.target.checked; heat = 1; }
      if (e.target.id === "sgturn") turning = e.target.checked;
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
    if (keyDown) { window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp); }
    raf = 0; resizer = null; keyDown = null; keyUp = null; root = null; canvas = null; ctx = null; picked = null; hover = null; drag = null; eye = null; to = null;
    pointers.clear(); held.clear();
    show = { race: true, element: true, narration: true };
  }

  window.SectMap = { mount, unmount };
})();
