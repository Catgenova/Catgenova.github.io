// AH Vault Lore tab's timeline: the sheet's events along a line, the one chosen as the centre in the middle and every
// other as far to the left or right as it happened before or after it (lore.js: each step along the line is ten times
// the days, so six days and a century both show; the faint marks say which is which). Drawn a little like the Mindmap:
// the heroes an event is tagged with circle it, in their element's colour, and a hero in more than one event has a
// thread from its light at one to its light at the next. Events that would sit on one another step above or below the
// line, on a stem that keeps their place in time. Pointing at a hero names it at every event it is in and stills the
// circling; a click on a hero or an event picks it as the tag the list below is shown by.
(function () {
  "use strict";
  const ELEMENT_COLOR = { fire: "#e8683f", wind: "#45c08e", water: "#5aa0ee", dark: "#a07be8", light: "#e6bf47" };
  const GOLD = "#ffd36b", INK = "#e4e6ea", DIM = "#8d929b", RULE = "#3a3d44", NIGHT = "#07080b";
  const FONT = "\"IBM Plex Mono\", ui-monospace, Menlo, monospace";
  const LANE = 104, ROOM = 66;   // from one row of events to the next; from an event to the edge (its ring and its name)
  const TICKS = [[1, "1 day"], [7, "1 week"], [30.44, "1 month"], [365.25, "1 year"], [3652.5, "10 years"], [36525, "100 years"], [365250, "1,000 years"]];
  let canvas = null, ctx = null, model = null, opts = {}, raf = 0, clock = 0, t0 = 0, W = 0, H = 0, y0 = 0, mid = 0, scale = 1;
  let nodes = [], dots = [], hover = null, onResize = null;

  const still = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colorOf = (h) => ELEMENT_COLOR[h.element] || "#b9bdc6";
  const same = (a, b) => String(a || "").trim().toLowerCase().replace(/^the\s+/, "") === String(b || "").trim().toLowerCase().replace(/^the\s+/, "");
  const caption = (e) => (e.when.centre ? "the centre" : window.Lore.whenText(e.when));

  // Where each event stands: along the line by its time, and on the line unless another is in its way.
  function place() {
    const box = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    W = Math.max(280, box.width || canvas.clientWidth || 600);
    const pad = W < 620 ? 44 : 120;
    mid = W / 2;
    scale = (mid - pad) / Math.max(1, ...model.events.map((e) => Math.abs(e.x)));
    ctx.font = `600 12px ${FONT}`;
    const lanes = new Map(), free = (lane, l, r) => !(lanes.get(lane) || []).some(([a, b]) => l < b && r > a);
    // The centre first, then the nearest to it: the centre keeps the line.
    const order = model.events.slice().sort((a, b) => !!b.when.centre - !!a.when.centre || Math.abs(a.x) - Math.abs(b.x));
    const laneOf = new Map();
    for (const e of order) {
      const x = mid + e.x * scale, half = Math.max(46, Math.max(ctx.measureText(e.name).width, ctx.measureText(caption(e)).width) / 2 + 10);
      const lane = [0, -1, 1, -2, 2, -3, 3].find((n) => free(n, x - half, x + half)) || 0;
      if (!lanes.has(lane)) lanes.set(lane, []);
      lanes.get(lane).push([x - half, x + half]);
      laneOf.set(e, lane);
    }
    const up = Math.max(0, ...[...laneOf.values()].map((n) => -n)), down = Math.max(0, ...laneOf.values());
    y0 = up * LANE + ROOM + 24;
    H = y0 + down * LANE + ROOM + 26;
    canvas.style.height = H + "px";
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nodes = model.events.map((e, i) => ({ e, x: mid + e.x * scale, y: y0 + laneOf.get(e) * LANE, lane: laneOf.get(e), r: e.when.centre ? 12 : 8, phase: i * 1.7 }));
  }

  // Each hero's light this moment: three rings round an event, the inner one quickest, squashed as if seen from above.
  function orbit() {
    dots = [];
    for (const n of nodes) n.e.heroes.forEach((hero, i) => {
      const ring = i % 3, r = 20 + ring * 7, a = (i / n.e.heroes.length) * Math.PI * 2 + n.phase + clock * (0.34 - ring * 0.08);
      dots.push({ hero, node: n, x: n.x + Math.cos(a) * r, y: n.y + Math.sin(a) * r * 0.62 });
    });
  }

  // The hero and the event the picture is about: the one pointed at, or else the tag the list is shown by.
  const activeHero = () => (hover && hover.hero) || (opts.tag && (dots.find((d) => same(d.hero.name, opts.tag)) || {}).hero) || null;
  const activeEvent = () => (hover && hover.node) || (opts.tag && nodes.find((n) => same(n.e.name, opts.tag))) || null;

  function draw() {
    if (!ctx) return;
    orbit();
    const hero = activeHero(), event = activeEvent();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = NIGHT; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "middle";

    // The marks: one for each tenfold of days, the same on both sides.
    ctx.font = `10px ${FONT}`; ctx.textAlign = "center";
    const said = []; // where a mark's words already are, so that the next mark's don't run into them
    for (const side of [-1, 1]) {
      for (const [days, label] of TICKS) {
        const x = mid + side * window.Lore.timeX(days) * scale;
        if (x < 26 || x > W - 26) break;
        ctx.strokeStyle = RULE; ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, 8); ctx.lineTo(x, H - 22); ctx.stroke();
        const half = ctx.measureText(label).width / 2 + 5;
        if (said.some(([a, b]) => x - half < b && x + half > a)) continue;
        said.push([x - half, x + half]);
        ctx.globalAlpha = 0.9; ctx.fillStyle = DIM; ctx.fillText(label, x, H - 11);
      }
    }
    ctx.globalAlpha = 0.9; ctx.fillStyle = DIM; ctx.font = `600 10px ${FONT}`;
    ctx.textAlign = "left"; ctx.fillText("◂ BEFORE", 10, 14);
    ctx.textAlign = "right"; ctx.fillText("AFTER ▸", W - 10, 14);

    // The line, and the stem of every event set above or below it.
    ctx.globalAlpha = 1; ctx.strokeStyle = RULE; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(10, y0); ctx.lineTo(W - 10, y0); ctx.stroke();
    for (const n of nodes) {
      if (!n.lane) continue;
      ctx.strokeStyle = GOLD; ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(n.x, y0); ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 0.8; ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(n.x, y0, 2.5, 0, Math.PI * 2); ctx.fill();
    }

    // The rings the heroes go round.
    for (const n of nodes) {
      if (!n.e.heroes.length) continue;
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1; ctx.globalAlpha = n === event ? 0.16 : 0.07;
      for (let ring = 0; ring < Math.min(3, n.e.heroes.length); ring++) { ctx.beginPath(); ctx.ellipse(n.x, n.y, 20 + ring * 7, (20 + ring * 7) * 0.62, 0, 0, Math.PI * 2); ctx.stroke(); }
    }

    // The threads: from a hero's light at one event to its light at the next, each bowed its own way.
    model.threads.forEach((th, k) => {
      const mine = th.events.map((e) => dots.find((d) => d.hero === th.hero && d.node.e === e)).filter(Boolean);
      const on = hero === th.hero, bow = (k % 2 ? 1 : -1) * (14 + (k % 5) * 7);
      ctx.strokeStyle = colorOf(th.hero); ctx.lineWidth = on ? 2 : 1; ctx.globalAlpha = on ? 0.95 : hero ? 0.1 : 0.42;
      for (let i = 1; i < mine.length; i++) {
        const a = mine[i - 1], b = mine[i];
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + bow, b.x, b.y); ctx.stroke();
      }
    });

    // The events.
    for (const n of nodes) {
      const centre = n.e.when.centre, lit = n === event;
      ctx.globalAlpha = 1; ctx.shadowColor = GOLD; ctx.shadowBlur = centre ? 22 : lit ? 14 : 8;
      ctx.fillStyle = "#14151a"; ctx.strokeStyle = GOLD; ctx.lineWidth = centre ? 3 : 2;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0;
      if (centre) { ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(n.x, n.y, 4.5, 0, Math.PI * 2); ctx.fill(); }
      if (lit) { ctx.strokeStyle = "#ffffff"; ctx.globalAlpha = 0.85; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 5, 0, Math.PI * 2); ctx.stroke(); }
    }

    // The heroes.
    for (const d of dots) {
      const on = d.hero === hero, c = colorOf(d.hero);
      ctx.globalAlpha = hero && !on ? 0.3 : 1; ctx.fillStyle = c; ctx.shadowColor = c; ctx.shadowBlur = on ? 12 : 6;
      ctx.beginPath(); ctx.arc(d.x, d.y, on ? 5 : 3.6, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }

    // The names: an event's under it (over it, for one set above the line), then the heroes being looked at.
    ctx.textAlign = "center";
    for (const n of nodes) {
      const over = n.lane < 0, wide = Math.max(ctx.measureText(n.e.name).width, 40) / 2 + 6, x = Math.min(W - wide, Math.max(wide, n.x));
      ctx.globalAlpha = 1; ctx.font = `600 12px ${FONT}`; ctx.fillStyle = n.e.when.centre ? GOLD : INK;
      ctx.fillText(n.e.name, Math.min(W - ctx.measureText(n.e.name).width / 2 - 6, Math.max(ctx.measureText(n.e.name).width / 2 + 6, x)), n.y + (over ? -57 : 42));
      ctx.font = `11px ${FONT}`; ctx.fillStyle = DIM;
      ctx.fillText(caption(n.e), Math.min(W - ctx.measureText(caption(n.e)).width / 2 - 6, Math.max(ctx.measureText(caption(n.e)).width / 2 + 6, x)), n.y + (over ? -42 : 57));
    }
    ctx.font = `600 11px ${FONT}`; ctx.textAlign = "left";
    const name = (d, x, y) => {
      const w = ctx.measureText(d.hero.name).width, at = Math.min(W - w - 6, Math.max(6, x < d.node.x ? x - w : x));
      ctx.globalAlpha = 0.85; ctx.fillStyle = NIGHT; ctx.fillRect(at - 3, y - 7, w + 6, 14);
      ctx.globalAlpha = 1; ctx.fillStyle = colorOf(d.hero); ctx.fillText(d.hero.name, at, y);
    };
    if (hero) { for (const d of dots) if (d.hero === hero) name(d, d.x + (d.x < d.node.x ? -9 : 9), d.y); }
    else if (event) {
      // Everyone in the event: named in a column on each side of its rings, top to bottom as they stand, a hair from each light to its name.
      for (const side of [-1, 1]) {
        const mine = dots.filter((d) => d.node === event && (d.x < event.x ? -1 : 1) === side).sort((a, b) => a.y - b.y);
        mine.forEach((d, i) => {
          const x = event.x + side * 46, y = event.y + (i - (mine.length - 1) / 2) * 14;
          ctx.strokeStyle = colorOf(d.hero); ctx.globalAlpha = 0.45; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(x - side * 3, y); ctx.stroke();
          name(d, x, y);
        });
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - t0) / 1000 || 0);
    t0 = now;
    if (!still() && !(hover && hover.hero)) clock += dt; // a hero pointed at waits, so it can be clicked
    draw();
    raf = requestAnimationFrame(frame);
  }

  // What is under the pointer: a hero's light first, then an event.
  function hit(ev) {
    const box = canvas.getBoundingClientRect(), x = ev.clientX - box.left, y = ev.clientY - box.top;
    let best = null, bd = 10 * 10;
    for (const d of dots) { const q = (d.x - x) ** 2 + (d.y - y) ** 2; if (q <= bd) { bd = q; best = d; } }
    if (best) return { hero: best.hero };
    const node = nodes.find((n) => (n.x - x) ** 2 + (n.y - y) ** 2 <= (n.r + 9) ** 2);
    return node ? { node } : null;
  }

  /** Starts drawing `m` (Lore.timeline's) on the canvas. `o.tag` is the tag the list is shown by; `o.pick(name)` is called on a click. */
  function start(el, m, o) {
    stop();
    canvas = el; ctx = el.getContext("2d"); model = m; opts = o || {}; hover = null;
    place();
    canvas.onpointermove = (ev) => { hover = hit(ev); canvas.style.cursor = hover ? "pointer" : "default"; };
    canvas.onpointerleave = () => { hover = null; };
    canvas.onclick = (ev) => {
      const h = hit(ev);
      if (h && opts.pick) opts.pick(h.hero ? h.hero.name : h.node.e.name);
    };
    onResize = () => { if (canvas) place(); };
    window.addEventListener("resize", onResize);
    t0 = performance.now();
    draw();
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    if (onResize) window.removeEventListener("resize", onResize);
    raf = 0; onResize = null; canvas = null; ctx = null; model = null; nodes = []; dots = []; hover = null;
  }

  /** For the tests: where everything is, in the canvas's own pixels. */
  const state = () => (!canvas ? null : {
    width: W, height: H, line: y0, centre: (nodes.find((n) => n.e.when.centre) || { e: {} }).e.name || "",
    events: nodes.map((n) => ({ name: n.e.name, x: n.x, y: n.y, lane: n.lane, when: caption(n.e), heroes: n.e.heroes.map((h) => h.name) })),
    threads: model.threads.map((th) => ({ hero: th.hero.name, events: th.events.map((e) => e.name) })),
    dots: dots.map((d) => ({ hero: d.hero.name, event: d.node.e.name, x: d.x, y: d.y })),
    hover: hover ? (hover.hero ? hover.hero.name : hover.node.e.name) : "",
  });

  window.LoreTimeline = { start, stop, state };
})();
