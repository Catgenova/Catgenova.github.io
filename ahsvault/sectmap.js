// AH Vault mindmap: every sect as a light in a dark space you can move through, the whole of it turning very slowly.
// A sect is pulled toward the race it is filed under (the Roadmap's races) and toward the elements its heroes are, and
// a white arc joins two sects whenever heroes of both stand or speak in the same narration scene. Each sect's heroes
// circle it, coloured by element, bigger with each star, and shaped by role (a triangle attacks, a square tanks, a
// cross supports; solid in the front line, a ring with a dot in the centre, hollow at the back). A sect something was changed for in the last week (the
// Sitelog) sends out rings. Nothing is stored: the map is drawn from the characters, the Roadmap's races, the
// Narration tab and the Sitelog as they are when the page opens. A hero's dot can be picked too (from close by, from
// its sect's list, or by name): the side panel then says how the hero is used in the game, from the same counts as the
// Hero usage tab (herousage.js), and a line joins it to the heroes it is fielded with most. The game's bosses are
// lights too (hexagons, by their race and element): one picked shows the fights against it and the heroes brought to
// them. Chips over the map leave only heroes of an element, role, line or star count lit, and a hero's light can be
// sized by how often it is fielded instead of by its stars. Lore combines biography mentions and recorded scene pairs.
// Optional blue lines show other relationships. Each hero panel lists the sources for its links.
//
// The lights are drawn with WebGL (no library): soft points and arcs added together, a glow laid over the bright ones,
// and lights away from where you are looking drawn wider and fainter. Names and outlines go over that on a plain canvas.
//
// Drag to look around, the wheel (or two fingers) to move in and out, W A S D or the arrows to fly, Q and E to sink
// and rise, shift-drag (or the right button) to slide; tap a light and the eye flies to it.
(function () {
  "use strict";
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
  const ELEMENT_COLOR = { fire: "#e8683f", wind: "#45c08e", water: "#5aa0ee", dark: "#a07be8", light: "#e6bf47" };
  const RACE_COLORS = ["#ff7a90", "#5fd0c8", "#f0a35a", "#8fb4ff", "#c9e06a", "#e58cf0", "#6fe0a0", "#ffd36b", "#9aa7ff", "#f08a6a", "#7fd4f0", "#d0b090"];
  const NO_RACE = "No race yet";
  const R = 520;            // the races stand on a ball this big; the elements on a small one inside it
  const NAMES_FROM = 430;   // a hero this near the eye is named
  const TURN = 0.035 / 3;   // radians a second: once round in about nine minutes
  const FRESH_DAYS = 7;     // a change this recent makes its sect send out rings
  const NEAR = 12, FAR = 20000;
  const FONT = "\"IBM Plex Mono\", ui-monospace, Menlo, monospace";
  const keyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const still = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const rgbOf = {};
  const rgb = (hex) => rgbOf[hex] || (rgbOf[hex] = [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]);
  const WHITE = "#ffffff", MOTE = [0.67, 0.71, 0.82];
  // A hero's dot is shaped by what it does (the last word of its class: "backline attack"): the shader's number for
  // each shape, and how much bigger to draw it so it weighs the same as a round one. No class yet: round.
  // Where it stands is the first word, and is how the shape is filled: solid in front, a ring with a dot in the
  // centre, hollow at the back. The shader gets both as one number: the shape, plus four for each line back.
  const SHAPES = { attack: [1, 1.45], tank: [2, 1.1], support: [3, 1.3] }, ROUND = [0, 1], LINES = { frontline: 0, center: 1, backline: 2 };
  const shapeOf = (c) => {
    const words = String(c.class || "").trim().toLowerCase().split(/\s+/), shape = SHAPES[words[words.length - 1]] || ROUND;
    return [shape[0] + 4 * (LINES[words[0]] || 0), shape[1]];
  };

  const roleOf = (c) => {
    const words = String(c.class || "").trim().toLowerCase().split(/\s+/), last = words[words.length - 1];
    return { role: SHAPES[last] ? last : "", line: words[0] in LINES ? words[0] : "" };
  };
  // The game's bosses: the fights counted against them are keyed by these ids (the game's challenge.json). The race is
  // read off the name until the Roadmap files the boss under one; the trials' and dungeons' keepers have none.
  const GAME_BOSSES = [
    ["boss_dragon", "Dragon", "fire", "Drake", "loot boss"], ["boss_rat_king", "Rat King", "dark", "Rat", "loot boss"],
    ["boss_carrion_king", "Carrion King", "wind", "Avian", "loot boss"], ["boss_labyrinth_king", "Labyrinth King", "fire", "Bull", "loot boss"],
    ["boss_snake_empress", "Snake Empress", "water", "Snake", "loot boss"], ["boss_winter_alpha", "Winter Alpha", "water", "Wolf", "loot boss"],
    ["boss_boar_king", "Boar King", "wind", "Boar", "loot boss"], ["boss_elder_bear", "Elder Bear", "fire", "Bear", "loot boss"],
    ["boss_lion_regent", "Lion Regent", "wind", "Cat", "loot boss"],
    ["attune_wind", "Gale Sovereign", "wind", "", "elemental boss"], ["attune_water", "Tideholder", "water", "", "elemental boss"],
    ["attune_fire", "Emberthrone", "fire", "", "elemental boss"], ["attune_dark", "Witherking", "dark", "", "elemental boss"],
    ["attune_light", "Aureate Choir", "light", "", "elemental boss"],
    ["dungeon_whetstone", "Forgefather", "fire", "", "dungeon keeper"], ["dungeon_arcana", "Arcane Warden", "dark", "", "dungeon keeper"],
    ["dungeon_xp", "Grandmaster", "light", "", "dungeon keeper"], ["dungeon_diamond", "Adamant Colossus", "water", "", "dungeon keeper"],
  ];
  // The chips over the map: a hero stays lit when it has one of the values picked in every group that has any picked.
  const FILTERS = [["element", ELEMENTS], ["role", ["attack", "tank", "support"]], ["line", ["frontline", "center", "backline"]], ["stars", ["5", "4", "3", "2", "1"]]];
  const CHIP = { attack: "▲ attack", tank: "■ tank", support: "✚ support", frontline: "front", center: "center", backline: "back" };
  let V, root = null, canvas = null, ctx = null, glc = null, gl = null, G = null, raf = 0, resizer = null, keyDown = null, keyUp = null, rootEvents = null;
  let nodes = [], ties = [], heroes = [], dust = [], stars = [], clouds = [], scenes = [];
  let show = { race: true, element: true, narration: true, boss: true }, turning = true, lines = "", snap = false;
  let size = { w: 0, h: 0 }, heat = 1, picked = null, hover = null, t0 = 0, clock = 0, dim = 0, frame = 0;
  // The eye looks at `at` from `far` away, round it by `yaw` and above it by `pitch`. `flight` is a journey under way.
  let cam = { at: { x: 0, y: 0, z: 0 }, yaw: 0.6, pitch: 0.28, far: 1250 }, flight = null;
  let eye = null; // this frame's eye: position, the three directions, and the lens
  let filters = { element: new Set(), role: new Set(), line: new Set(), stars: new Set() }, filtering = false;
  let sizeBy = "stars"; // or "usage": a hero's light as big as it is fielded often
  const pointers = new Map(), held = new Set();
  let drag = null;
  // The hero picked, the one under the pointer, and the picked hero's most usual partners (hero → how usual, 0 to 1).
  let pickedHero = null, hoverHero = null, friends = new Map(), friendSects = new Set(), heroById = new Map();
  // The game's fight counts, read the first time a hero is picked: the days asked for, and what came back.
  let usage = { days: 7, data: null, error: "", loading: false };
  // The Lore box: the heroes linked by biography or scene ({ a, b, mutual, says }, a and b the heroes' lights), those
  // a tie touches, and the picked hero's.
  let loreOn = false, loreLines = [], loreHeroes = new Set(), loreFriends = new Set();
  const GOLD = "#ffd36b", OTHER = "#a9baff";
  let allTies = [], missingRegister = false;
  const optional = t => !t.says.length && !t.scenes.some(s => s.direct);
  function selectLore(includeOther) {
    loreLines = includeOther ? allTies : allTies.filter(t => !optional(t));
    loreHeroes = new Set(loreLines.flatMap(t => [t.a, t.b]));
  }
  const relation = t => t.says.length ? "" : [...new Set(t.scenes.filter(s => optional(t) || s.direct).map(s => s.form))].join(", ");
  const notice = () => missingRegister ? '<p class="small">Relationship register unavailable. Showing biography links only.</p>' : '';
  const loreOf = (h) => loreLines.filter((t) => t.a === h || t.b === h);

  // ---- the graph ---------------------------------------------------------------------------------------------------

  // Points spread evenly over a ball.
  function onBall(i, n, r) {
    if (n === 1) return { x: 0, y: r, z: 0 };
    const y = 1 - (2 * (i + 0.5)) / n, ring = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    return { x: Math.cos(a) * ring * r, y: y * r, z: Math.sin(a) * ring * r };
  }
  const rnd = (r) => (Math.random() - 0.5) * r;

  function build(state, roadmap, log, relationships) {
    const known = (window.Roadmap && window.Roadmap.knownRace) || {};
    const filed = (roadmap && roadmap.races) || {};
    const bySect = new Map();
    for (const c of state.characters || []) {
      if (!c.sect) continue;
      const key = keyOf(c.sect);
      if (!bySect.has(key)) bySect.set(key, { key, name: c.sect, heroes: [] });
      bySect.get(key).heroes.push(c);
    }
    nodes = []; ties = []; heroes = []; scenes = []; heroById = new Map();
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
    const byName = new Map(), byId = new Map(), byKey = new Map();
    for (const s of sects) {
      const race = races.get(filed[s.key] || known[s.key] || NO_RACE);
      const mixOf = {};
      for (const c of s.heroes) if (ELEMENT_COLOR[c.element]) mixOf[c.element] = (mixOf[c.element] || 0) + 1;
      const n = { kind: "sect", id: "sect:" + s.key, key: s.key, name: s.name, race, mix: mixOf, list: s.heroes, color: race.color, r: 10, scenes: [], fresh: 0, changed: [] };
      n.x = race.ax * 0.7 + rnd(160); n.y = race.ay * 0.7 + rnd(160); n.z = race.az * 0.7 + rnd(160);
      nodes.push(n); byKey.set(s.key, n);
      ties.push({ kind: "race", a: n, b: race, w: 1 });
      for (const e of Object.keys(mixOf)) ties.push({ kind: "element", a: n, b: elements.get(e), w: mixOf[e] / s.heroes.length });
      s.heroes.forEach((c, i) => {
        byName.set(String(c.name || "").toLowerCase(), n); byId.set(String(c.id || "").toLowerCase(), n);
        // Each hero circles in a ring of its own, tilted its own way. Its dot grows with its stars: a five-star is
        // about three times a one-star across.
        const tilt = Math.random() * Math.PI, lean = Math.random() * Math.PI * 2;
        heroes.push({ id: String(c.id || ""), sect: n, c, color: ELEMENT_COLOR[c.element] || "#b9bdc6", orbit: 20 + (i % 3) * 7 + (Number(c.stars) || 1), angle: (i / s.heroes.length) * Math.PI * 2,
          speed: 0.12 + (i % 4) * 0.035, ct: Math.cos(tilt), st: Math.sin(tilt), cl: Math.cos(lean), sl: Math.sin(lean), world: 0.5 + (Number(c.stars) || 1) * 0.8, byStars: 0.5 + (Number(c.stars) || 1) * 0.8, want: 0.5 + (Number(c.stars) || 1) * 0.8,
          fade: 1, match: true, shape: shapeOf(c), ...roleOf(c) });
      });
    }
    // Bosses: the game's own, and any others in the Vault's Bosses tab, each drawn toward its race and its element.
    const bossRace = (window.Roadmap && window.Roadmap.knownBossRace) || {}, fileKey = (id) => "boss_" + String(id).toLowerCase().replace(/[^a-z0-9-]/g, "");
    const bossList = GAME_BOSSES.map(([key, name, element, race, what]) => ({ key, name, element, race: filed[fileKey(key)] || race, what }));
    for (const b of state.bosses || []) {
      const name = b.name || b.id;
      if (bossList.some((x) => keyOf(x.name) === keyOf(name))) continue;
      bossList.push({ key: String(b.id || "").toLowerCase(), name, element: "", race: filed[fileKey(b.id)] || bossRace[keyOf(name)] || "", what: "boss in the Vault's Bosses tab", vault: b.id });
    }
    for (const b of bossList) {
      const race = races.get(b.race) || null, el = elements.get(b.element) || null, parts = (race ? 1 : 0) + (el ? 1 : 0) || 1;
      const n = { kind: "boss", id: "boss:" + b.key, key: b.key, name: b.name, what: b.what, vault: b.vault, race, element: el, color: el ? el.color : race ? race.color : "#b9bdc6", r: 12 };
      n.x = ((race ? race.ax * 0.85 : 0) + (el ? el.ax : 0)) / parts + rnd(120);
      n.y = ((race ? race.ay * 0.85 : 0) + (el ? el.ay : 0)) / parts + rnd(120);
      n.z = ((race ? race.az * 0.85 : 0) + (el ? el.az : 0)) / parts + rnd(120);
      nodes.push(n);
      if (race) ties.push({ kind: "boss", a: n, b: race, w: 1 });
      if (el) ties.push({ kind: "boss", a: n, b: el, w: 0.6 });
    }
    for (const n of nodes) { if (n.ax !== undefined) { n.x = n.ax; n.y = n.ay; n.z = n.az; } n.vx = 0; n.vy = 0; n.vz = 0; }
    for (const h of heroes) heroById.set(h.id, h);
    missingRegister = !relationships?.length;
    allTies = (window.Lore ? window.Lore.mapTies(state.characters || [], relationships || []) : [])
      .map(t => ({ ...t, a: heroById.get(t.a), b: heroById.get(t.b) })).filter(t => t.a && t.b);
    selectLore(false);

    // Narration: a scene ties every pair of sects with a hero standing in it or speaking in it.
    const said = state.lines || [], pair = new Map(), byScene = new Map();
    for (const sc of state.scenes || []) {
      const who = new Set(Object.values(sc.slots || {}).filter(Boolean));
      for (const l of said) if (l.stage === sc.stage && l.phase === sc.phase && l.speaker) who.add(l.speaker);
      const there = [...new Set([...who].map((w) => byName.get(String(w).toLowerCase())).filter(Boolean))];
      const scene = { stage: sc.stage, phase: sc.phase, status: sc.status || "", sects: there };
      scenes.push(scene); byScene.set(`${sc.stage} ${sc.phase}`.toLowerCase(), scene);
      for (const n of there) n.scenes.push(scene);
      for (let i = 0; i < there.length; i++) for (let j = i + 1; j < there.length; j++) {
        const id = [there[i].key, there[j].key].sort().join("|");
        if (!pair.has(id)) { const tie = { kind: "narration", a: there[i], b: there[j], w: 0, scenes: [] }; pair.set(id, tie); ties.push(tie); }
        pair.get(id).w++; pair.get(id).scenes.push(scene);
      }
    }
    // Each tie bows its own way a little, so arcs from one hub fan out rather than lie on one another.
    for (const tie of ties) { tie.bx = rnd(1); tie.by = rnd(1); tie.bz = rnd(1); }

    // The Sitelog: what was changed in the last week, and for which sect: a hero (its page, art, kit or effects), the
    // sect's own page, or a scene its heroes are in. Only what and when is kept, never who.
    const span = FRESH_DAYS * 864e5, today = Date.now();
    for (const e of (log && log.entries) || []) {
      const when = Date.parse(e.at);
      if (!(today - when < span)) continue;
      const target = String(e.target || "").toLowerCase(), area = String(e.area || "");
      const hit = area === "Narration" ? (byScene.get(target) || { sects: [] }).sects
        : area === "Sects" ? [byKey.get(keyOf(target))]
        : area === "Characters" || area === "Art" || area === "Skills" ? [byId.get(target)] : [];
      for (const n of hit) {
        if (!n) continue;
        n.fresh = Math.max(n.fresh, clamp(1 - (today - when) / span, 0.25, 1));
        if (n.changed.length < 6) n.changed.push({ at: when, area, action: String(e.action || "") });
      }
    }

    dust = [];
    for (const tie of ties) {
      const count = tie.kind === "narration" ? 40 + 10 * Math.min(6, tie.w) : tie.kind === "race" ? 22 : Math.round(3 + 16 * tie.w);
      // Motes stream from a sect to what it is tied to; between two sects they go both ways.
      for (let i = 0; i < count; i++) dust.push({ tie, p: Math.random(), speed: (0.035 + Math.random() * 0.06) * (tie.kind === "narration" && Math.random() < 0.5 ? -1 : 1),
        ox: rnd(14), oy: rnd(14), oz: rnd(14), size: 2.2 + Math.random() * 2.6 });
    }
    // Far, faint motes that belong to nothing: they are what makes moving through the space read as moving.
    stars = [];
    for (let i = 0; i < 1500; i++) {
      const p = onBall(i, 1500, R * (0.5 + Math.random() * 3.2));
      stars.push({ x: p.x + rnd(160), y: p.y + rnd(160), z: p.z + rnd(160), a: 0.16 + Math.random() * 0.44, s: 3 + Math.random() * 5 });
    }
    // A haze round each race's sects, in its colour: a few puffs a race, set a little apart.
    clouds = [];
    for (const race of races.values()) for (let i = 0; i < 4; i++) clouds.push({ race, ox: rnd(1.1), oy: rnd(1.1), oz: rnd(1.1), s: 0.8 + Math.random() * 0.6 });
    refilter(); resize();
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
      const rest = tie.kind === "race" ? 170 : tie.kind === "narration" ? 130 : tie.kind === "boss" ? 120 : 0;
      const k = (tie.kind === "race" ? 0.03 : tie.kind === "narration" ? 0.02 : tie.kind === "boss" ? 0.025 * tie.w : 0.006 * tie.w) * heat;
      const dx = tie.b.x - tie.a.x, dy = tie.b.y - tie.a.y, dz = tie.b.z - tie.a.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, f = ((d - rest) * k) / d;
      tie.a.vx += dx * f; tie.a.vy += dy * f; tie.a.vz += dz * f; tie.b.vx -= dx * f; tie.b.vy -= dy * f; tie.b.vz -= dz * f;
    }
    for (const n of nodes) {
      if (n.ax !== undefined) { n.vx += (n.ax - n.x) * 0.08 * heat; n.vy += (n.ay - n.y) * 0.08 * heat; n.vz += (n.az - n.z) * 0.08 * heat; }
      else { n.vx -= n.x * 0.0012 * heat; n.vy -= n.y * 0.0012 * heat; n.vz -= n.z * 0.0012 * heat; }
      n.vx *= 0.82; n.vy *= 0.82; n.vz *= 0.82; n.x += n.vx; n.y += n.vy; n.z += n.vz;
    }
    heat *= 0.992;
  }

  // A tie is an arc: it leaves one light, bows out from the middle of the space (and a little its own way), and comes
  // in to the other. `t` runs from 0 at the first light to 1 at the second.
  const arc = { x: 0, y: 0, z: 0 };
  function bow(tie) {
    const a = tie.a, b = tie.b, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, mz = (a.z + b.z) / 2;
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), out = Math.hypot(mx, my, mz) || 1, k = len * 0.22;
    tie.cx = mx + (mx / out + tie.bx * 0.7) * k; tie.cy = my + (my / out + tie.by * 0.7) * k; tie.cz = mz + (mz / out + tie.bz * 0.7) * k;
  }
  function along(tie, t) {
    const u = 1 - t, p = u * u, q = 2 * u * t, s = t * t;
    arc.x = p * tie.a.x + q * tie.cx + s * tie.b.x; arc.y = p * tie.a.y + q * tie.cy + s * tie.b.y; arc.z = p * tie.a.z + q * tie.cz + s * tie.b.z;
    return arc;
  }

  // ---- the eye -------------------------------------------------------------------------------------------------------

  function look() {
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const back = { x: cp * sy, y: sp, z: cp * cy };
    const f = { x: -back.x, y: -back.y, z: -back.z }, r = { x: cy, y: 0, z: -sy };
    const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
    eye = { x: cam.at.x + back.x * cam.far, y: cam.at.y + back.y * cam.far, z: cam.at.z + back.z * cam.far, f, r, u, lens: 0.95 * Math.min(size.w, size.h) };
  }
  // A point in the space, as the eye has it on the page: where, how big a unit is there (`k`), and how far ahead (`d`).
  // The shaders do the same sum.
  function place(x, y, z) {
    const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z, d = dx * eye.f.x + dy * eye.f.y + dz * eye.f.z;
    if (d <= NEAR) return null;
    return { x: size.w / 2 + (eye.lens * (dx * eye.r.x + dy * eye.r.y + dz * eye.r.z)) / d, y: size.h / 2 - (eye.lens * (dx * eye.u.x + dy * eye.u.y + dz * eye.u.z)) / d, k: eye.lens / d, d };
  }
  // Far things dim, so near and far can be told apart.
  const fog = (d) => clamp(760 / d, 0.14, 1);

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  // A journey to somewhere: the eye draws back, swings round a little and comes in, rather than going in a straight
  // line. Someone who has asked for less motion is simply put there.
  function journey(x, y, z, far, swing) {
    const dist = Math.hypot(x - cam.at.x, y - cam.at.y, z - cam.at.z), calm = still();
    flight = { t: 0, dur: calm ? 0.001 : clamp(1.1 + dist / 900 + Math.abs(far - cam.far) / 2600, 1.2, 2.6), from: { x: cam.at.x, y: cam.at.y, z: cam.at.z, far: cam.far, yaw: cam.yaw, pitch: cam.pitch },
      x, y, z, far, swing: calm ? 0 : swing, lift: calm ? 0 : dist * 0.32, pitch: swing ? 0.22 : cam.pitch };
  }

  function fly(dt) {
    if (flight) {
      const f = flight; f.t = Math.min(1, f.t + dt / f.dur);
      const e = ease(f.t);
      cam.at.x = mix(f.from.x, f.x, e); cam.at.y = mix(f.from.y, f.y, e); cam.at.z = mix(f.from.z, f.z, e);
      cam.far = mix(f.from.far, f.far, e) + Math.sin(Math.PI * f.t) * f.lift;
      cam.yaw = f.from.yaw + f.swing * e; cam.pitch = mix(f.from.pitch, f.pitch, e);
      if (f.t >= 1) flight = null;
    }
    if (held.size && eye) {
      const go = (held.has("w") || held.has("arrowup") ? 1 : 0) - (held.has("s") || held.has("arrowdown") ? 1 : 0);
      const side = (held.has("d") || held.has("arrowright") ? 1 : 0) - (held.has("a") || held.has("arrowleft") ? 1 : 0);
      const rise = (held.has("e") ? 1 : 0) - (held.has("q") ? 1 : 0);
      if (go || side || rise) {
        const v = 320 * dt; flight = null;
        cam.at.x += (eye.f.x * go + eye.r.x * side) * v; cam.at.y += (eye.f.y * go + eye.r.y * side + rise) * v; cam.at.z += (eye.f.z * go + eye.r.z * side) * v;
      }
    }
    if (turning && !drag && !flight && !hoverHero && !still()) cam.yaw += TURN * dt;
  }

  // ---- WebGL: the lights ---------------------------------------------------------------------------------------------

  const EYE = `uniform vec3 uEye, uR, uU, uF; uniform vec2 uView; uniform float uLens;
    vec4 seen(vec3 p, out float d) {
      vec3 v = p - uEye; d = dot(v, uF);
      return vec4(uLens * dot(v, uR) / (uView.x * 0.5), uLens * dot(v, uU) / (uView.y * 0.5), d * ${((FAR + NEAR) / (FAR - NEAR)).toFixed(6)} - ${((2 * FAR * NEAR) / (FAR - NEAR)).toFixed(4)}, d);
    }`;
  const SHADERS = {
    // A light: a disc with a firm edge, or a glow that falls away. One that is not where the eye is looking is spread
    // wider and thinner, which is what reads as depth.
    pointV: `attribute vec3 aPos; attribute float aSize; attribute vec4 aColor; attribute float aSoft; attribute float aShape;
      uniform float uDpr, uFocus, uBlur, uMax; varying vec4 vColor; varying float vSoft; varying float vShape; varying float vPx; ${EYE}
      void main() {
        float d; gl_Position = seen(aPos, d);
        float z = max(d, ${NEAR.toFixed(1)});
        float off = uBlur * clamp(abs(z - uFocus) / max(uFocus, 60.0) - 0.25, 0.0, 1.6);
        float px = aSize * uLens / z * uDpr * (1.0 + off * 1.5);
        float a = aColor.a * clamp(760.0 / z, 0.14, 1.0) / pow(1.0 + off * 1.5, 1.7); // spread wider, so thinner
        if (px < 1.5) { a *= px / 1.5; px = 1.5; }
        if (px > uMax) { a *= uMax / px; px = uMax; }
        gl_PointSize = px; vColor = vec4(aColor.rgb, a); vSoft = max(aSoft, clamp(off, 0.0, 1.0)); vShape = aShape; vPx = px;
      }`,
    // `r` is how far out a spot is, 0 at the middle and 1 at the edge of the shape: round, a triangle point up, a
    // square, or a cross. The line it stands in is the filling: all of it, a rim with a dot in the middle, or the rim
    // alone (with a little light left inside, so it still reads as one body). Too small to show a rim, it is solid.
    pointF: `precision mediump float; varying vec4 vColor; varying float vSoft; varying float vShape; varying float vPx;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0; vec2 p = abs(q);
        float line = floor(vShape / 4.0 + 0.01), kind = vShape - line * 4.0;
        float r = length(q);
        if (kind > 2.5) r = min(max(p.x / 0.36, p.y / 0.96), max(p.y / 0.36, p.x / 0.96));
        else if (kind > 1.5) r = max(p.x, p.y) / 0.84;
        else if (kind > 0.5) { float t = q.y - 0.15; r = max(t, 0.866 * p.x - 0.5 * t) / 0.55; }
        if (r > 1.0) discard;
        float body = 1.0;
        if (line > 0.5) {
          body = max(0.16, smoothstep(0.5, 0.6, r));
          if (line < 1.5) body = max(body, 1.0 - smoothstep(0.24, 0.34, r));
          body = mix(1.0, body, clamp((vPx - 7.0) / 5.0, 0.0, 1.0));
        }
        float m = mix((1.0 - smoothstep(0.8, 1.0, r)) * body, (1.0 - r) * (1.0 - r), vSoft);
        gl_FragColor = vec4(vColor.rgb * vColor.a * m, 1.0);
      }`,
    lineV: `attribute vec3 aPos; attribute vec4 aColor; varying vec4 vColor; ${EYE}
      void main() { float d; gl_Position = seen(aPos, d); vColor = vec4(aColor.rgb, aColor.a * clamp(760.0 / max(d, 1.0), 0.14, 1.0)); }`,
    lineF: `precision mediump float; varying vec4 vColor; void main() { gl_FragColor = vec4(vColor.rgb * vColor.a, 1.0); }`,
    quadV: `attribute vec2 aP; varying vec2 vUv; void main() { vUv = aP * 0.5 + 0.5; gl_Position = vec4(aP, 0.0, 1.0); }`,
    // What is bright enough to glow.
    brightF: `precision mediump float; uniform sampler2D uTex; varying vec2 vUv;
      void main() { vec3 c = texture2D(uTex, vUv).rgb; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(0.3, 0.9, l), 1.0); }`,
    blurF: `precision mediump float; uniform sampler2D uTex; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(uTex, vUv).rgb * 0.227027;
        c += (texture2D(uTex, vUv + uDir * 1.384615).rgb + texture2D(uTex, vUv - uDir * 1.384615).rgb) * 0.316216;
        c += (texture2D(uTex, vUv + uDir * 3.230769).rgb + texture2D(uTex, vUv - uDir * 3.230769).rgb) * 0.070270;
        gl_FragColor = vec4(c, 1.0);
      }`,
    // The picture and its glow together, on the page's dark, a little darker toward the corners.
    mixF: `precision mediump float; uniform sampler2D uTex, uGlow; uniform float uAmount; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(uTex, vUv).rgb + texture2D(uGlow, vUv).rgb * uAmount + vec3(0.027, 0.031, 0.043);
        float edge = length(vUv - 0.5) * 1.25;
        gl_FragColor = vec4(c * (1.0 - 0.38 * edge * edge), 1.0);
      }`,
  };

  function program(vs, fs) {
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader"); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, vs)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "program");
    const out = { p, a: {}, u: {} };
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i < n; i++) { const a = gl.getActiveAttrib(p, i); out.a[a.name] = gl.getAttribLocation(p, a.name); }
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const u = gl.getActiveUniform(p, i); out.u[u.name] = gl.getUniformLocation(p, u.name); }
    return out;
  }
  function target(w, h) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h };
  }
  function setUp() {
    gl = glc.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) return false;
    G = { point: program(SHADERS.pointV, SHADERS.pointF), line: program(SHADERS.lineV, SHADERS.lineF), bright: program(SHADERS.quadV, SHADERS.brightF),
      blur: program(SHADERS.quadV, SHADERS.blurF), mix: program(SHADERS.quadV, SHADERS.mixF), points: gl.createBuffer(), lines: gl.createBuffer(), quad: gl.createBuffer(),
      pv: new Float32Array(10 * 8192), lv: new Float32Array(7 * 16384), pn: 0, ln: 0, max: Math.min(1024, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64), scene: null, a: null, b: null };
    gl.bindBuffer(gl.ARRAY_BUFFER, G.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.disable(gl.DEPTH_TEST);
    return true;
  }
  function targets() {
    if (!gl || !G) return;
    for (const t of [G.scene, G.a, G.b]) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const w = glc.width, h = glc.height, qw = Math.max(2, w >> 2), qh = Math.max(2, h >> 2);
    G.scene = target(w, h); G.a = target(qw, qh); G.b = target(qw, qh);
  }
  // One light into the batch: where, how far across in the space's own units, its colour and strength, soft or firm.
  function dot(x, y, z, across, c, a, soft, shape) {
    if (a <= 0.003) return;
    if ((G.pn + 1) * 10 > G.pv.length) { const more = new Float32Array(G.pv.length * 2); more.set(G.pv); G.pv = more; }
    const v = G.pv, i = G.pn++ * 10;
    v[i] = x; v[i + 1] = y; v[i + 2] = z; v[i + 3] = across; v[i + 4] = c[0]; v[i + 5] = c[1]; v[i + 6] = c[2]; v[i + 7] = a; v[i + 8] = soft; v[i + 9] = shape || 0;
  }
  function seg(x, y, z, c, a) {
    if ((G.ln + 1) * 7 > G.lv.length) { const more = new Float32Array(G.lv.length * 2); more.set(G.lv); G.lv = more; }
    const v = G.lv, i = G.ln++ * 7;
    v[i] = x; v[i + 1] = y; v[i + 2] = z; v[i + 3] = c[0]; v[i + 4] = c[1]; v[i + 5] = c[2]; v[i + 6] = a;
  }
  function eyeTo(prog) {
    gl.uniform3f(prog.u.uEye, eye.x, eye.y, eye.z); gl.uniform3f(prog.u.uR, eye.r.x, eye.r.y, eye.r.z);
    gl.uniform3f(prog.u.uU, eye.u.x, eye.u.y, eye.u.z); gl.uniform3f(prog.u.uF, eye.f.x, eye.f.y, eye.f.z);
    gl.uniform2f(prog.u.uView, size.w, size.h); gl.uniform1f(prog.u.uLens, eye.lens);
  }
  function pass(prog, from, to, set) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, to ? to.w : glc.width, to ? to.h : glc.height);
    gl.useProgram(prog.p);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, from.tex); gl.uniform1i(prog.u.uTex, 0);
    if (set) set();
    gl.bindBuffer(gl.ARRAY_BUFFER, G.quad); gl.enableVertexAttribArray(prog.a.aP); gl.vertexAttribPointer(prog.a.aP, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function paint() {
    const dpr = glc.width / size.w;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.scene.fb); gl.viewport(0, 0, G.scene.w, G.scene.h);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    if (G.ln) {
      const p = G.line; gl.useProgram(p.p); eyeTo(p);
      gl.bindBuffer(gl.ARRAY_BUFFER, G.lines); gl.bufferData(gl.ARRAY_BUFFER, G.lv.subarray(0, G.ln * 7), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(p.a.aPos); gl.vertexAttribPointer(p.a.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(p.a.aColor); gl.vertexAttribPointer(p.a.aColor, 4, gl.FLOAT, false, 28, 12);
      gl.drawArrays(gl.LINES, 0, G.ln);
    }
    if (G.pn) {
      const p = G.point; gl.useProgram(p.p); eyeTo(p);
      gl.uniform1f(p.u.uDpr, dpr); gl.uniform1f(p.u.uFocus, cam.far); gl.uniform1f(p.u.uBlur, lines ? 0 : 1); gl.uniform1f(p.u.uMax, G.max);
      gl.bindBuffer(gl.ARRAY_BUFFER, G.points); gl.bufferData(gl.ARRAY_BUFFER, G.pv.subarray(0, G.pn * 10), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(p.a.aPos); gl.vertexAttribPointer(p.a.aPos, 3, gl.FLOAT, false, 40, 0);
      gl.enableVertexAttribArray(p.a.aSize); gl.vertexAttribPointer(p.a.aSize, 1, gl.FLOAT, false, 40, 12);
      gl.enableVertexAttribArray(p.a.aColor); gl.vertexAttribPointer(p.a.aColor, 4, gl.FLOAT, false, 40, 16);
      gl.enableVertexAttribArray(p.a.aSoft); gl.vertexAttribPointer(p.a.aSoft, 1, gl.FLOAT, false, 40, 32);
      gl.enableVertexAttribArray(p.a.aShape); gl.vertexAttribPointer(p.a.aShape, 1, gl.FLOAT, false, 40, 36);
      gl.drawArrays(gl.POINTS, 0, G.pn);
    }
    gl.disable(gl.BLEND);
    // The glow: what is bright, made small, smeared across and down twice, and laid back over the picture.
    pass(G.bright, G.scene, G.a);
    for (const far of [1, 2.2]) {
      pass(G.blur, G.a, G.b, () => gl.uniform2f(G.blur.u.uDir, far / G.a.w, 0));
      pass(G.blur, G.b, G.a, () => gl.uniform2f(G.blur.u.uDir, 0, far / G.a.h));
    }
    pass(G.mix, G.scene, null, () => { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, G.a.tex); gl.uniform1i(G.mix.u.uGlow, 1); gl.uniform1f(G.mix.u.uAmount, lines ? 0.6 : 0.85); });
  }

  // ---- drawing -----------------------------------------------------------------------------------------------------

  const tied = (n) => !picked || n === picked || friendSects.has(n) || ties.some((t) => show[t.kind] && ((t.a === picked && t.b === n) || (t.b === picked && t.a === n)));
  // How strongly something shows: fully, or faded back once a light is picked and this is not tied to it.
  const lit = (yes) => (yes ? 1 : mix(1, 0.14, dim));
  const shown = (tie) => (lines ? tie.kind === lines : show[tie.kind]);

  function draw(now) {
    const dt = Math.min(0.05, (now - t0) / 1000 || 0); t0 = now; clock += dt;
    const moving = !still();
    step(); fly(dt); look();
    dim += ((picked ? 1 : 0) - dim) * (1 - Math.exp(-dt * 4));
    const grow = 1 - Math.exp(-dt * 5);
    G.pn = 0; G.ln = 0;
    const white = rgb(WHITE);

    for (const s of stars) dot(s.x, s.y, s.z, s.s, MOTE, s.a, 1);
    for (const n of nodes) n.on = lit(tied(n)) * (filtering && n.kind === "sect" && !n.matches ? 0.3 : 1);
    if (!lines) {
      // The haze round each race's sects: about where they are, and as wide as they are spread.
      for (const race of nodes) {
        if (race.kind !== "race") continue;
        let n = 1, cx = race.x, cy = race.y, cz = race.z, spread = 110;
        for (const s of nodes) if (s.race === race) { cx += s.x; cy += s.y; cz += s.z; n++; }
        cx /= n; cy /= n; cz /= n;
        for (const s of nodes) if (s.race === race) spread = Math.max(spread, Math.hypot(s.x - cx, s.y - cy, s.z - cz));
        race.haze = { x: cx, y: cy, z: cz, r: spread };
      }
      for (const c of clouds) { const h = c.race.haze; dot(h.x + c.ox * h.r, h.y + c.oy * h.r, h.z + c.oz * h.r, h.r * 2.6 * c.s, rgb(c.race.color), 0.05 * c.race.on, 1); }
    }
    for (const tie of ties) {
      if (!shown(tie)) continue;
      bow(tie);
      if (lines) continue; // as a constellation the ties are drawn sharp and straight, over the lights
      const on = lit(!picked || tie.a === picked || tie.b === picked), c = tie.kind === "narration" ? white : rgb(tie.b.color);
      const a = (tie.kind === "narration" ? 0.75 : tie.kind === "race" ? 0.3 : 0.08 + 0.2 * tie.w) * on;
      let px = tie.a.x, py = tie.a.y, pz = tie.a.z;
      for (let i = 1; i <= 14; i++) { const p = along(tie, i / 14); seg(px, py, pz, c, a); seg(p.x, p.y, p.z, c, a); px = p.x; py = p.y; pz = p.z; }
    }
    if (!lines) for (const m of dust) {
      const tie = m.tie;
      if (!show[tie.kind]) continue;
      if (moving) { m.p += m.speed * dt; if (m.p > 1) m.p -= 1; if (m.p < 0) m.p += 1; }
      const p = along(tie, m.p), swell = Math.sin(m.p * Math.PI);
      // A mote is brightest mid-way and fades as it arrives, so the stream reads as going somewhere.
      dot(p.x + m.ox * swell, p.y + m.oy * swell, p.z + m.oz * swell, m.size, tie.kind === "narration" ? white : rgb(tie.b.color),
        (tie.kind === "narration" ? 0.95 : 0.6) * (0.3 + 0.7 * swell) * lit(!picked || tie.a === picked || tie.b === picked), 0.6);
    }
    for (const h of heroes) {
      if (moving && !hoverHero) h.angle += h.speed * dt; // they wait while the pointer is on one, so it can be tapped
      h.world += (h.want - h.world) * grow; h.fade += ((h.match ? 1 : 0.07) - h.fade) * grow;
      h.p = null;
      if (lines) continue;
      // A ring in the flat, tipped over by `tilt`, then swung round by `lean`.
      const ox = Math.cos(h.angle) * h.orbit, oz = Math.sin(h.angle) * h.orbit, ty = -oz * h.st, tz = oz * h.ct;
      const x = h.sect.x + ox * h.cl + tz * h.sl, y = h.sect.y + ty, z = h.sect.z - ox * h.sl + tz * h.cl;
      h.p = place(x, y, z); h.x = x; h.y = y; h.z = z;
      // With a hero picked, it and its partners stay bright and the rest step back. With Lore ticked and no hero
      // picked, the heroes the lore ties to another stay bright.
      const c = rgb(h.color), near = h === pickedHero || friends.has(h) || loreFriends.has(h);
      const on = (h.on = (near ? 1 : pickedHero || friends.size ? h.sect.on * mix(1, 0.45, dim) : loreOn && !loreHeroes.has(h) ? h.sect.on * 0.3 : h.sect.on) * h.fade);
      dot(x, y, z, h.world * 2.5 * h.shape[1], c, 0.85 * on, 0, h.shape[0]);
      dot(x, y, z, h.world * 6, c, (h === pickedHero ? 0.35 : 0.1) * on, 1);
    }
    if (loreOn && !lines) {
      const confirmed = rgb(GOLD), indirect = rgb(OTHER);
      for (const t of loreLines) {
        // Every tie when nothing is picked; a picked hero's own; a picked sect's heroes'.
        const mine = pickedHero ? t.a === pickedHero || t.b === pickedHero : picked && picked.kind === "sect" ? t.a.sect === picked || t.b.sect === picked : !picked;
        const color = optional(t) ? indirect : confirmed;
        const a = (t.mutual ? 0.85 : 0.5) * (mine ? 1 : 0.12) * Math.min(t.a.fade, t.b.fade);
        seg(t.a.x, t.a.y, t.a.z, color, a); seg(t.b.x, t.b.y, t.b.z, color, a);
        if (mine) { dot(t.a.x, t.a.y, t.a.z, t.a.world * 9, color, 0.16, 1); dot(t.b.x, t.b.y, t.b.z, t.b.world * 9, color, 0.16, 1); }
      }
    }
    for (const n of nodes) {
      if (n.kind === "boss" && (!show.boss || lines)) { n.p = null; continue; } // bosses can be put away, and are not part of a constellation
      n.p = place(n.x, n.y, n.z);
      const c = rgb(n.color), beat = n.fresh ? 1 + 0.4 * n.fresh * (0.5 + 0.5 * Math.sin(clock * 2.2 + n.x)) : 1;
      dot(n.x, n.y, n.z, n.r * 7, c, 0.26 * n.on * beat, 1);
      dot(n.x, n.y, n.z, n.r * 2, c, 0.4 * n.on, 1);
    }
    paint();
    over(dt);
    if (snap) { snap = false; save(); }
    raf = requestAnimationFrame(draw);
  }

  // Over the lights, on a plain canvas: each light's outline, the rings of a sect that was changed lately, the sharp
  // lines of a constellation, and the names.
  function over(dt) {
    // Names glide to where they belong rather than jump there, and keep the side and the place they had.
    const glide = 1 - Math.exp(-dt * 9), last = frame++;
    ctx.setTransform(devicePixelRatio || 1, 0, 0, devicePixelRatio || 1, 0, 0);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, size.w, size.h);
    if (lines) for (const tie of ties) {
      if (tie.kind !== lines || !tie.a.p || !tie.b.p) continue;
      ctx.globalAlpha = 0.8 * lit(!picked || tie.a === picked || tie.b === picked) * fog((tie.a.p.d + tie.b.p.d) / 2) * (tie.kind === "element" ? 0.25 + 0.75 * tie.w : 1);
      ctx.strokeStyle = tie.kind === "narration" ? WHITE : tie.b.color; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(tie.a.p.x, tie.a.p.y); ctx.lineTo(tie.b.p.x, tie.b.p.y); ctx.stroke();
    }
    // Far lights first, so a near one is drawn over them.
    const order = nodes.filter((n) => n.p).sort((a, b) => b.p.d - a.p.d);
    for (const n of order) {
      const { x, y } = n.p, r = clamp(n.r * n.p.k * 1.25, 2.5, 60), haze = fog(n.p.d);
      if (n.fresh && !still()) for (let i = 0; i < 2; i++) {
        // A ring leaves the sect every second or two, widening and fading: brighter the newer the change.
        const t = (((clock / 3.2 + i * 0.5 + n.y * 0.01) % 1) + 1) % 1;
        ctx.globalAlpha = (1 - t) * (1 - t) * 0.85 * n.fresh * n.on * haze; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, r * (1 + t * 3.6), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = n.on * haze; ctx.strokeStyle = n.color; ctx.lineWidth = n === picked || n === hover ? 2.5 : 1.5;
      ctx.beginPath();
      if (n.kind === "race") ctx.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
      else if (n.kind === "element") { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
      else if (n.kind === "boss") { for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; ctx[i ? "lineTo" : "moveTo"](x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); }
      else ctx.arc(x, y, r * 0.75, 0, Math.PI * 2);
      ctx.stroke();
    }

    // The hero picked: a ring round it, and a line to each of the heroes it is fielded with most. A boss picked: a line
    // to each of the heroes most used against it.
    const from = pickedHero ? pickedHero.p : picked && picked.kind === "boss" ? picked.p : null;
    if (from) {
      ctx.strokeStyle = WHITE; ctx.lineWidth = 1;
      for (const [h, share] of friends) {
        if (!h.p) continue;
        ctx.globalAlpha = 0.2 + 0.55 * share;
        ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(h.p.x, h.p.y); ctx.stroke();
      }
    }
    if (pickedHero && pickedHero.p) {
      const p = pickedHero.p, r = clamp(pickedHero.world * p.k * 1.25, 1, 22);
      ctx.strokeStyle = WHITE; ctx.globalAlpha = 0.95; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 5 + (still() ? 0 : Math.sin(clock * 3) * 1.2), 0, Math.PI * 2); ctx.stroke();
    }
    if (hoverHero && hoverHero.p && hoverHero !== pickedHero) {
      const p = hoverHero.p;
      ctx.globalAlpha = 0.6; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, clamp(hoverHero.world * p.k * 1.25, 1, 22) + 4, 0, Math.PI * 2); ctx.stroke();
    }

    // Names: on a short line leading away from the middle of the view, nearest first so they keep their place. As a
    // constellation every sect is named, and larger.
    ctx.textBaseline = "middle";
    const taken = [], big = lines ? 1.3 : 1, minor = (n) => n.kind === "sect" || n.kind === "boss";
    for (const n of order.slice().reverse().sort((a, b) => (b === picked) - (a === picked) || minor(a) - minor(b))) {
      const haze = fog(n.p.d);
      if (minor(n) && !lines && n.p.d > 1500 && n !== picked && n !== hover) continue;
      const { x, y } = n.p;
      if (x < -80 || x > size.w + 80 || y < -40 || y > size.h + 40) continue;
      // Which side its name is on: kept until the light is well across the middle of the view, so one at the middle
      // (the one picked) doesn't have its name thrown from side to side as the space turns.
      const seen = n.named === last;
      if (!seen) { n.right = x >= size.w / 2; n.up = y < size.h / 2; }
      else {
        if (n.right ? x < size.w / 2 - 70 : x > size.w / 2 + 70) n.right = !n.right;
        if (n.up ? y > size.h / 2 + 70 : y < size.h / 2 - 70) n.up = !n.up;
      }
      n.named = frame;
      const right = n.right, up = n.up, r = clamp(n.r * n.p.k, 4, 40);
      const lead = r + 10, ex = x + (right ? lead : -lead);
      const label = minor(n) ? n.name : n.name.toUpperCase(), px = (minor(n) ? clamp(11 * Math.sqrt(n.p.k * 1.3), 10, 18) : clamp(13 * Math.sqrt(n.p.k * 1.3), 12, 22)) * big;
      ctx.font = (minor(n) ? "600 " : "700 ") + px.toFixed(1) + "px " + FONT;
      const wide = ctx.measureText(label).width + 26, x0 = right ? ex : ex - wide;
      let ey = y + (up ? -lead : lead);
      for (let tries = 0; tries < 6 && taken.some((t) => x0 < t.x + t.w && x0 + wide > t.x && Math.abs(ey - t.y) < px + 3); tries++) ey += up ? -(px + 3) : px + 3;
      taken.push({ x: x0, y: ey, w: wide });
      // Where the name is drawn: on its way to that place, from where it was a frame ago.
      n.lx = seen ? n.lx + (x0 - x - n.lx) * glide : x0 - x; n.ly = seen ? n.ly + (ey - y - n.ly) * glide : ey - y;
      const bx = x + n.lx, by = y + n.ly, onRight = bx + wide / 2 >= x, edge = onRight ? bx : bx + wide;
      ctx.globalAlpha = 0.7 * n.on * haze; ctx.strokeStyle = "#8d929b"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + (onRight ? r * 0.6 : -r * 0.6), y + (by < y ? -r * 0.6 : r * 0.6)); ctx.lineTo(edge, by); ctx.lineTo(edge + (onRight ? 10 : -10), by); ctx.stroke();
      ctx.textAlign = "left";
      ctx.globalAlpha = n.on * Math.max(haze, n === picked || n === hover || lines ? 1 : 0.35);
      ctx.fillStyle = minor(n) ? "#e4e6ea" : n.color;
      ctx.fillText(label, bx + (onRight ? 14 : 12), by);
      if (minor(n) && (n === picked || n === hover || n.p.d < 520)) {
        ctx.font = (px * 0.82).toFixed(1) + "px " + FONT; ctx.fillStyle = n.kind === "boss" ? n.color : n.race.color; ctx.globalAlpha = 0.85 * n.on * haze;
        ctx.fillText(n.kind === "boss" ? "boss" : n.race.name, bx + (onRight ? 14 : 12), by + px + 1);
      }
    }
    // Close to a sect, its heroes are named: fading in as you come near, and stepping round names already there.
    ctx.textAlign = "left";
    const marked = (h) => h === pickedHero || h === hoverHero || friends.has(h) || loreFriends.has(h);
    // A hero named a frame ago keeps its place before others are fitted in, and a name comes and goes by fading, so
    // heroes passing one another don't make their names blink.
    const nameOf = (h, sure) => {
      const p = h.p;
      let ok = !!p && (sure || (p.d <= NAMES_FROM && h.match)) && p.x > -60 && p.x < size.w + 60 && p.y > -20 && p.y < size.h + 20, px = 0, x0 = 0;
      const label = String(h.c.name || "");
      if (p) {
        px = clamp(10 * Math.sqrt(p.k), sure ? 11 : 10, 15);
        ctx.font = (sure ? "700 " : "500 ") + px.toFixed(1) + "px " + FONT;
        x0 = p.x + clamp(h.world * p.k * 1.25, 1, 22) + (h === pickedHero ? 10 : 5);
      }
      if (ok) {
        const wide = ctx.measureText(label).width + 8;
        if (!sure && taken.some((t) => x0 < t.x + t.w && x0 + wide > t.x && Math.abs(p.y - t.y) < px + 1)) ok = false;
        else taken.push({ x: x0, y: p.y, w: wide });
      }
      const want = !ok ? 0 : sure ? 1 : clamp((NAMES_FROM - p.d) / 110, 0, 1) * h.sect.on;
      h.na = p ? (h.na || 0) + (want - (h.na || 0)) * glide : 0;
      h.named = ok ? frame : 0;
      if (!p || h.na < 0.02) return;
      ctx.globalAlpha = h.na;
      ctx.fillStyle = "#07080b"; ctx.fillText(label, x0 + 1, p.y + 1);
      ctx.fillStyle = h === pickedHero ? WHITE : h.color; ctx.fillText(label, x0, p.y);
    };
    // The hero picked, its partners and the one under the pointer are named from any distance, and first; then those
    // named a frame ago; then the rest.
    for (const h of heroes) h.kept = h.named === last;
    for (const h of heroes) if (marked(h)) nameOf(h, true);
    for (const h of heroes) if (!marked(h) && h.kept) nameOf(h, false);
    for (const h of heroes) if (!marked(h) && !h.kept) nameOf(h, false);
    ctx.globalAlpha = 1;
  }

  // The view as it is this moment, as a picture to keep: the lights, and what is drawn over them, on one canvas.
  function save() {
    const out = document.createElement("canvas"); out.width = glc.width; out.height = glc.height;
    const c = out.getContext("2d");
    c.drawImage(glc, 0, 0); c.drawImage(canvas, 0, 0, out.width, out.height);
    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "ah-mindmap.png";
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, "image/png");
  }

  // ---- the side panel ------------------------------------------------------------------------------------------------

  const sceneName = (s) => `${esc(s.stage)} ${esc(s.phase)}`;
  const sectLink = (n) => `<button class="link" data-pick="${esc(n.id)}">${esc(n.name)}</button>`;
  const ago = (when) => { const h = (Date.now() - when) / 36e5; return h < 1 ? "this hour" : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} d ago`; };

  // ---- a hero's usage ------------------------------------------------------------------------------------------------

  const MODES = {
    tower: "Endless Tower", loot: "Loot bosses", elemental: "Elemental bosses", dungeon: "Dungeons", campaign: "Campaign",
    trial: "Element Trials", pvp: "Ranked arena", raid: "Raid", guildboss: "Guild boss", rift: "World Rift",
    story: "Hero stories", festival: "Festival", event: "Limited event",
  };
  // The Hero usage tab's balance flags, by the same measures (herousage.js FLAG).
  const FLAG = { lift: 0.10, minFights: 30, everywhere: 0.5, everywhereFights: 50, shelfOwned: 0.25, shelfPicked: 0.02, shelfFights: 50 };
  const num = (n) => Number(n || 0).toLocaleString();
  const short = (n) => { n = Number(n || 0); return n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e4 ? Math.round(n / 1e3) + "k" : Math.round(n).toLocaleString(); };
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 + "%" : "–");
  const avg = (sum, n, d = 1) => (n ? (Math.round((sum / n) * 10 ** d) / 10 ** d).toLocaleString() : "–");
  const nth = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
  const pts = (x) => (x > 0 ? "+" : "") + Math.round(100 * x) + " pts";
  const heroName = (id) => (heroById.get(id) ? heroById.get(id).c.name : id);
  const keyName = (m, k) => (m === "story" ? heroName(k) : String(k).replace(/^(loot|elemental|dungeon|trial|raid|guild)_/, "").replace(/[_-]/g, " "));
  const add = (to, from) => { to.fights += Number(from.fights || 0); to.wins += Number(from.wins || 0); };

  // What the game sent (rows of counts), gathered by hero.
  function tally(d) {
    const all = { fights: 0, wins: 0 }, perMode = {}, by = {}, partners = {};
    // And by where it was fought (a boss's id): the fights there, and every hero's share of them.
    const byKey = {}, keyed = (k) => byKey[k] || (byKey[k] = { fights: 0, wins: 0, turns: 0, team: 0, modes: {}, heroes: {} });
    for (const m of d.modes || []) if (m.key) {
      const k = keyed(m.key); add(k, m); k.turns += Number(m.turns || 0); k.team += Number(m.heroes || 0);
      add(k.modes[m.mode] || (k.modes[m.mode] = { fights: 0, wins: 0 }), m);
    }
    for (const r of d.heroes || []) if (r.key) { const k = keyed(r.key); add(k.heroes[r.hero] || (k.heroes[r.hero] = { hero: r.hero, fights: 0, wins: 0 }), r); }
    for (const m of d.modes || []) { add(perMode[m.mode] || (perMode[m.mode] = { fights: 0, wins: 0 }), m); add(all, m); }
    for (const r of d.heroes || []) {
      const h = by[r.hero] || (by[r.hero] = { fights: 0, wins: 0, stars: 0, levels: 0, damage: 0, healing: 0, modes: {}, keys: {} });
      for (const k of ["fights", "wins", "stars", "levels", "damage", "healing"]) h[k] += Number(r[k] || 0);
      add(h.modes[r.mode] || (h.modes[r.mode] = { fights: 0, wins: 0 }), r);
      if (r.key) add(h.keys[r.mode + "|" + r.key] || (h.keys[r.mode + "|" + r.key] = { mode: r.mode, key: r.key, fights: 0, wins: 0 }), r);
    }
    for (const p of d.pairs || []) for (const [me, other] of [[p.a, p.b], [p.b, p.a]]) {
      const mine = partners[me] || (partners[me] = {});
      add(mine[other] || (mine[other] = { other, fights: 0, wins: 0 }), p);
    }
    for (const id of Object.keys(partners)) partners[id] = Object.values(partners[id]).sort((a, b) => b.fights - a.fights);
    const ids = Object.keys(by).filter((id) => by[id].fights > 0);
    const rank = (of) => Object.fromEntries(ids.slice().sort((a, b) => of(by[b]) - of(by[a])).map((id, i) => [id, i + 1]));
    return { all, perMode, by, byKey, partners, fielded: ids.length, byFights: rank((h) => h.fights), byDamage: rank((h) => h.damage / h.fights), byHealing: rank((h) => h.healing / h.fights),
      owned: d.owned || {}, players: Number(d.players || 0), defense: Object.fromEntries((d.defense || []).map((x) => [x.hero, x])) };
  }

  async function loadUsage() {
    const days = usage.days;
    usage.loading = true; usage.error = ""; usage.data = null; friendsOf(); panel();
    let data = null, error = "";
    try { data = tally(await V.api("/api/moderation/hero-usage?days=" + days)); } catch (e) { error = (e && e.message) || "no answer"; }
    if (usage.days !== days) return; // other days were asked for meanwhile
    usage.loading = false; usage.data = data; usage.error = error; friendsOf(); resize(); panel();
    if (error && sizeBy === "usage") V.toast("The game's fights can't be read: " + error, true);
  }

  // The picked hero's most usual partners, or the heroes most used against the picked boss: for the lines on the map.
  function friendsOf() {
    friends = new Map(); friendSects = new Set(); loreFriends = new Set();
    if (loreOn && pickedHero) for (const t of loreOf(pickedHero)) { const o = t.a === pickedHero ? t.b : t.a; loreFriends.add(o); friendSects.add(o.sect); }
    if (!usage.data) return;
    let list = [];
    if (pickedHero) list = (usage.data.partners[pickedHero.id] || []).slice(0, 6).map((x) => [x.other, x.fights]);
    else if (picked && picked.kind === "boss") list = Object.values((usage.data.byKey[picked.key] || { heroes: {} }).heroes).sort((a, b) => b.fights - a.fights).slice(0, 8).map((x) => [x.hero, x.fights]);
    const top = list.length ? list[0][1] : 1;
    for (const [id, n] of list) { const h = heroById.get(id); if (h) { friends.set(h, n / top); friendSects.add(h.sect); } }
  }

  function usageOf(h, u) {
    const row = u.by[h.id], fights = row ? row.fights : 0, own = Number(u.owned[h.id] || 0), def = u.defense[h.id];
    const rest = u.all.fights - fights, without = fights && rest ? (u.all.wins - row.wins) / rest : null, lift = without === null ? null : row.wins / fights - without;
    const flags = [];
    if (lift !== null && fights >= FLAG.minFights && rest >= FLAG.minFights) {
      if (lift >= FLAG.lift) flags.push(["sg-up", "Carrying", "wins 10+ points more than the fights without it"]);
      else if (lift <= -FLAG.lift) flags.push(["sg-down", "Dead weight", "wins 10+ points less than the fights without it"]);
    }
    if (u.all.fights >= FLAG.everywhereFights && fights / u.all.fights > FLAG.everywhere) flags.push(["", "Everywhere", "in over half of all teams"]);
    if (u.players && u.all.fights >= FLAG.shelfFights && own / u.players >= FLAG.shelfOwned && fights / u.all.fights < FLAG.shelfPicked) flags.push(["", "On the shelf", "owned by a quarter of players or more, in under 2% of teams"]);
    const line = (label, value) => `<dt>${label}</dt><dd>${value}</dd>`;
    const stats = [];
    if (!fights) stats.push(line("Fights", `none in these days <span class="muted">of ${num(u.all.fights)}</span>`));
    else {
      stats.push(line("Fights", `${num(fights)} <span class="muted">${nth(u.byFights[h.id])} most fielded of ${num(u.fielded)}</span>`));
      stats.push(line("Picked", `in ${pct(fights, u.all.fights)} of all fights`));
      stats.push(line("Won", `<span class="${lift > 0.05 ? "sg-up" : lift < -0.05 ? "sg-down" : ""}">${pct(row.wins, fights)}</span>${without === null ? "" : ` <span class="muted">${pct(u.all.wins - row.wins, rest)} without it · ${pts(lift)}</span>`}`));
      if (row.stars) stats.push(line("Fielded at", `${avg(row.stars, fights)}★ · level ${avg(row.levels, fights, 0)}`));
      if (row.damage) stats.push(line("Damage a fight", `${short(row.damage / fights)} <span class="muted">${nth(u.byDamage[h.id])}</span>`));
      if (row.healing) stats.push(line("Healing a fight", `${short(row.healing / fights)} <span class="muted">${nth(u.byHealing[h.id])}</span>`));
    }
    stats.push(line("Owned by", u.players ? `${pct(own, u.players)} of players <span class="muted">${num(own)} of ${num(u.players)}</span>` : num(own)));
    if (def) stats.push(line("Arena defenses", `on ${num(def.teams)} now${Number(def.holds) + Number(def.falls) ? ` · holds ${pct(def.holds, Number(def.holds) + Number(def.falls))} of ${num(Number(def.holds) + Number(def.falls))}` : ""}`));
    const table = (head, rows) => `<table class="lo-table"><tr>${head.map((x) => `<th>${x}</th>`).join("")}</tr>${rows.join("")}</table>`;
    const won = (x, pool) => {
      const other = pool ? pool.fights - x.fights : 0, wo = other ? (pool.wins - x.wins) / other : null, d = wo === null || !x.fights ? 0 : x.wins / x.fights - wo;
      return `<td class="${d > 0.05 ? "sg-up" : d < -0.05 ? "sg-down" : ""}"${wo === null ? "" : ` title="without it: ${pct(pool.wins - x.wins, other)}"`}>${pct(x.wins, x.fights)}</td>`;
    };
    const modes = row ? Object.entries(row.modes).filter((m) => m[1].fights).sort((a, b) => b[1].fights - a[1].fights) : [];
    const keys = row ? Object.values(row.keys).filter((k) => k.fights).sort((a, b) => b.fights - a.fights).slice(0, 6) : [];
    const mates = (u.partners[h.id] || []).slice(0, 6);
    return `${flags.length ? `<div class="hu-modes">${flags.map(([cls, name, why]) => `<span class="chip ${cls}" title="${esc(why)}">${name}</span>`).join("")}</div>` : ""}
      <dl class="sg-stats">${stats.join("")}</dl>
      ${modes.length ? `<h3>By mode</h3>${table(["Mode", "Fights", `<span title="of that mode's fights, how many it fought in">Picked</span>`, `<span title="green: the team wins clearly more with it than without; red: clearly less">Won</span>`],
        modes.map(([m, x]) => `<tr><td>${esc(MODES[m] || m)}</td><td>${num(x.fights)}</td><td>${pct(x.fights, (u.perMode[m] || {}).fights)}</td>${won(x, u.perMode[m])}</tr>`))}` : ""}
      ${keys.length ? `<h3>Fought most</h3>${table(["Where", "Fights", "Won"], keys.map((k) => `<tr><td>${esc(keyName(k.mode, k.key))} <span class="muted">${esc((MODES[k.mode] || k.mode).toLowerCase())}</span></td><td>${num(k.fights)}</td>${won(k)}</tr>`))}` : ""}
      ${mates.length ? `<h3>Fielded with</h3>${table(["Hero", "Fights", "Won"], mates.map((x) => `<tr><td>${heroById.has(x.other) ? `<button class="link" data-hero="${esc(x.other)}" style="color:${heroById.get(x.other).color}">${esc(heroName(x.other))}</button>` : esc(x.other)}</td><td>${num(x.fights)}</td><td>${pct(x.wins, x.fights)}</td></tr>`))}
        <p class="muted small">The white lines on the map lead to these heroes.</p>` : ""}`;
  }

  function heroPanel(h) {
    const c = h.c;
    return `<h3 style="color:${h.color}">${esc(c.name)} <a class="small" href="#/c/${esc(c.id)}">open the hero</a></h3>
      <div class="small">${Number(c.stars) || "?"}★${c.element ? " · " + esc(c.element) : ""}${c.class ? " · " + esc(c.class) : ""} · of ${sectLink(h.sect)}</div>
      <h3>In the game <select id="sgdays" aria-label="Days">${[1, 7, 30, 90, 180].map((n) => `<option value="${n}"${n === usage.days ? " selected" : ""}>last ${n === 1 ? "day" : n + " days"}</option>`).join("")}</select></h3>
      ${usage.loading ? `<p class="muted small"><span class="spinner"></span> Counting the game's fights…</p>`
        : usage.error ? `<p class="muted small">Its usage can't be read: ${esc(usage.error)}</p>`
        : usage.data ? usageOf(h, usage.data) : ""}
      <p class="muted small">Counts of the fights the game server ran, test accounts left out; owners and defenses are as they stand now. Every hero side by side is on the <a href="#/herousage">Hero usage</a> tab.</p>
      ${loreOfHero(h)}
      <p><button data-pick="${esc(h.sect.id)}">Back to ${esc(h.sect.name)}</button> <button data-pick="">All sects</button></p>`;
  }

  // What the lore says ties a hero to others: each of them, with the line that names it and whose lore the line is in.
  const heroLink = (h) => `<button class="link" data-hero="${esc(h.id)}" style="color:${h.color}">${esc(h.c.name)}</button>`;
  function loreOfHero(h) {
    const other = (t) => (t.a === h ? t.b : t.a);
    const mine = loreOf(h).sort((a, b) => b.mutual - a.mutual || String(other(a).c.name).localeCompare(other(b).c.name));
    const has = String(h.c.lore || "").trim();
    if (!mine.length) return `<h3>In the lore</h3>${notice()}<p class="muted small">${has ? "No links in this view." : "No lore written for it yet."} <a href="#/c/${esc(h.c.id)}">${has ? "Open its lore" : "Write it"}</a></p>`;
    return `<h3>In the lore</h3>${notice()}${mine.map((t) => {
      const o = other(t);
      return `<div class="small">${heroLink(o)}${o.sect !== h.sect ? ` <span class="muted">of ${esc(o.sect.name)}</span>` : ""}${!t.says.length || t.mutual ? "" : ` <span class="muted">${t.says[0].by === h.id ? "named here" : "names it"}</span>`}</div>
        ${t.scenes.filter(s => s.direct || root.querySelector("#sgother").checked).map(s =>
          `<div class="sg-lore small"><span class="who">${esc(s.id)} · ${esc(s.form)}</span> ${esc(s.title)}</div>`).join("")}
        ${t.says.map((s) => `<div class="sg-lore small"><span class="who">${esc(heroName(s.by))}'s lore</span> <q>${esc(s.quote)}</q></div>`).join("")}`;
    }).join("")}${loreOn ? "" : `<p class="muted small">Tick Lore over the map to see these as lines.</p>`}`;
  }
  // With Lore ticked and nothing picked: how much of the lore there is, and every tie.
  function lorePanel() {
    const written = heroes.filter((h) => String(h.c.lore || "").trim()).length;
    const rows = loreLines.slice().sort((a, b) => b.mutual - a.mutual || String(a.a.c.name).localeCompare(b.a.c.name) || String(a.b.c.name).localeCompare(b.b.c.name));
    return `<h3 style="color:${GOLD}">Lore</h3>
      <p class="muted small">${written} of ${heroes.length} heroes have lore written. Gold links show biography mentions and recorded scenes. Blue links show only proposed, indirect or parallel connections. Select a hero to see the sources.</p>${notice()}
      <h3>${rows.length} tie${rows.length === 1 ? "" : "s"} between ${loreHeroes.size} heroes</h3>
      ${rows.map((t) => `<div class="small">${heroLink(t.a)} <span class="muted">${!t.says.length ? esc(relation(t)) : t.mutual ? "and" : t.says[0].by === t.a.id ? "names" : "is named by"}</span> ${heroLink(t.b)}</div>`).join("") || `<p class="muted small">No links in this view.</p>`}
      <p class="muted small">The world's own names (places, peoples, events) are on the <a href="#/lore">Lore</a> tab.</p>`;
  }
  // A sect's heroes the lore ties to heroes of other sects.
  function sectLore(n) {
    const out = new Map();
    for (const t of loreLines) {
      if ((t.a.sect === n) === (t.b.sect === n)) continue;
      const [mine, other] = t.a.sect === n ? [t.a, t.b] : [t.b, t.a];
      if (!out.has(other.sect)) out.set(other.sect, []);
      out.get(other.sect).push(`${heroLink(mine)} and ${heroLink(other)}${optional(t) ? " (" + esc(relation(t)) + ")" : ""}`);
    }
    const inside = loreLines.filter((t) => t.a.sect === n && t.b.sect === n).length;
    if (!out.size && !inside) return "";
    return `<h3>In the lore</h3>${notice()}${inside ? `<div class="small muted">${inside} tie${inside === 1 ? "" : "s"} among its own heroes</div>` : ""}
      ${[...out].map(([s, pairs]) => `<div class="small">with ${sectLink(s)}: ${pairs.join(", ")}</div>`).join("")}`;
  }

  // The heroes the chips over the map leave lit.
  function matchList() {
    if (!filtering) return "";
    const list = heroes.filter((h) => h.match).sort((a, b) => (Number(b.c.stars) || 0) - (Number(a.c.stars) || 0) || String(a.c.name).localeCompare(b.c.name));
    return `<h3>${list.length} hero${list.length === 1 ? "" : "es"} shown <button class="link small" data-clear="1">show all</button></h3>
      <div class="small">${list.slice(0, 120).map((h) => `<button class="link" data-hero="${esc(h.id)}" style="color:${h.color}">${esc(h.c.name)}</button>`).join(" · ")}${list.length > 120 ? ` <span class="muted">and ${list.length - 120} more</span>` : ""}</div>`;
  }
  const bossesOf = (n) => {
    const list = nodes.filter((x) => x.kind === "boss" && (x.race === n || x.element === n));
    return list.length ? `<h3>Bosses</h3>${list.map((b) => `<div class="small">${sectLink(b)} <span class="muted">${esc(b.what)}</span></div>`).join("")}` : "";
  };
  const grid = (head, rows) => `<table class="lo-table"><tr>${head.map((x) => `<th>${x}</th>`).join("")}</tr>${rows.join("")}</table>`;

  // A boss: the fights against it over the days chosen, and the heroes brought to them.
  function bossPanel(n) {
    const u = usage.data, row = u && u.byKey[n.key];
    let body = "";
    if (usage.loading) body = `<p class="muted small"><span class="spinner"></span> Counting the game's fights…</p>`;
    else if (usage.error) body = `<p class="muted small">Its fights can't be read: ${esc(usage.error)}</p>`;
    else if (u && (!row || !row.fights)) body = `<p class="muted small">No fight against it in these days.</p>`;
    else if (u) {
      const rate = row.wins / row.fights;
      const list = Object.values(row.heroes).filter((x) => x.fights).sort((a, b) => b.fights - a.fights);
      const best = list.filter((x) => x.fights >= 5).sort((a, b) => b.wins / b.fights - a.wins / a.fights || b.fights - a.fights).slice(0, 5);
      const who = (x) => (heroById.has(x.hero) ? `<button class="link" data-hero="${esc(x.hero)}" style="color:${heroById.get(x.hero).color}">${esc(heroName(x.hero))}</button>` : esc(x.hero));
      const won = (x) => { const d = x.wins / x.fights - rate; return `<td class="${d > 0.05 ? "sg-up" : d < -0.05 ? "sg-down" : ""}">${pct(x.wins, x.fights)}</td>`; };
      const modes = Object.entries(row.modes).filter((m) => m[1].fights).sort((a, b) => b[1].fights - a[1].fights);
      body = `<dl class="sg-stats"><dt>Fights</dt><dd>${num(row.fights)}</dd><dt>Won</dt><dd>${pct(row.wins, row.fights)}</dd>
          ${row.wins && row.turns ? `<dt>Turns to win</dt><dd>${avg(row.turns, row.wins, 0)}</dd>` : ""}${row.team ? `<dt>Heroes a team</dt><dd>${avg(row.team, row.fights)}</dd>` : ""}</dl>
        ${modes.length > 1 ? grid(["Mode", "Fights", "Won"], modes.map(([m, x]) => `<tr><td>${esc(MODES[m] || m)}</td><td>${num(x.fights)}</td><td>${pct(x.wins, x.fights)}</td></tr>`)) : modes.length ? `<p class="muted small">All in ${esc((MODES[modes[0][0]] || modes[0][0]).toLowerCase())}.</p>` : ""}
        <h3>Used against it</h3>
        ${grid(["Hero", "Fights", `<span title="of the fights against it, how many the hero fought in">In</span>`, `<span title="green: wins clearly more than the fights against it do overall; red: clearly less">Won</span>`],
          list.slice(0, 12).map((x) => `<tr><td>${who(x)}</td><td>${num(x.fights)}</td><td>${pct(x.fights, row.fights)}</td>${won(x)}</tr>`))}
        <p class="muted small">The white lines on the map lead to the eight most used${list.length > 12 ? `; ${list.length - 12} more heroes fought it` : ""}.</p>
        ${best.length >= 3 ? `<h3>Win most against it</h3>${grid(["Hero", "Fights", "Won"], best.map((x) => `<tr><td>${who(x)}</td><td>${num(x.fights)}</td>${won(x)}</tr>`))}<p class="muted small">Of the heroes with five fights or more.</p>` : ""}`;
    }
    const hub = [n.element, n.race].filter(Boolean).map((x) => `<button class="link" data-pick="${esc(x.id)}" style="color:${x.color}">${esc(x.name)}</button>`).join(" · ");
    return `<h3 style="color:${n.color}">${esc(n.name)}${n.vault ? ` <a class="small" href="#/bosses/${esc(n.vault)}">open the boss</a>` : ""}</h3>
      <div class="small">${esc(n.what[0].toUpperCase() + n.what.slice(1))}${hub ? " · " + hub : ""}</div>
      <h3>Fought <select id="sgdays" aria-label="Days">${[1, 7, 30, 90, 180].map((d) => `<option value="${d}"${d === usage.days ? " selected" : ""}>last ${d === 1 ? "day" : d + " days"}</option>`).join("")}</select></h3>
      ${body}
      <p class="muted small">Counts of the fights the game server ran, in every mode the boss appears in; test accounts left out.</p>
      <p><button data-pick="">Back to all sects</button></p>`;
  }
  function panel() {
    const box = root && root.querySelector("#sgside");
    if (!box) return;
    // Nothing picked and no chip on: no panel at all, and the map has the whole width.
    const bare = !pickedHero && !picked && !filtering && !loreOn;
    if (box.hidden !== bare) { box.hidden = bare; if (canvas && gl) fit(); }
    if (bare) { box.innerHTML = ""; return; }
    if (pickedHero) { box.innerHTML = heroPanel(pickedHero); return; }
    const n = picked;
    if (n && n.kind === "boss") { box.innerHTML = bossPanel(n); return; }
    if (!n) { box.innerHTML = filtering ? matchList() : lorePanel(); return; }
    if (n.kind === "sect") {
      const mine = ties.filter((t) => t.kind === "narration" && (t.a === n || t.b === n));
      const kin = nodes.filter((x) => x.kind === "sect" && x !== n && x.race === n.race);
      box.innerHTML = `<h3>${esc(n.name)} <a class="small" href="#/sects/${esc(n.key)}">open the sect</a></h3>
        <div class="small">Race: <button class="link" data-pick="${esc(n.race.id)}" style="color:${n.race.color}">${esc(n.race.name)}</button>${kin.length ? ` <span class="muted">with ${kin.map(sectLink).join(", ")}</span>` : ""}</div>
        <div class="sg-mix">${ELEMENTS.filter((e) => n.mix[e]).map((e) => `<span style="flex:${n.mix[e]};background:${ELEMENT_COLOR[e]}" title="${esc(e)}: ${n.mix[e]}">${esc(e)} ${n.mix[e]}</span>`).join("")}</div>
        <h3>Heroes</h3>
        <div class="small">${n.list.slice().sort((a, b) => (b.stars || 0) - (a.stars || 0) || String(a.name).localeCompare(b.name)).map((c) =>
          `<button class="link" data-hero="${esc(c.id)}" style="color:${ELEMENT_COLOR[c.element] || "inherit"}">${esc(c.name)}</button> <span class="muted">${Number(c.stars) || "?"}★</span>`).join(" · ")}</div>
        <p class="muted small">Pick a hero for how it is used in the game.</p>
        <h3>In the narration</h3>
        ${n.scenes.length ? `<div class="small">Scenes: ${n.scenes.map(sceneName).join(", ")}</div>` : `<p class="muted small">None of its heroes is in a written scene yet.</p>`}
        ${mine.map((t) => `<div class="small">with ${sectLink(t.a === n ? t.b : t.a)} <span class="muted">${t.scenes.map(sceneName).join(", ")}</span></div>`).join("")}
        ${sectLore(n)}
        ${n.changed.length ? `<h3>Changed this week</h3>${n.changed.map((c) => `<div class="small">${esc(c.area)} <span class="muted">${esc(c.action)}, ${esc(ago(c.at))}</span></div>`).join("")}` : ""}
        <p><button data-pick="">Back to all sects</button></p>`;
      return;
    }
    const members = nodes.filter((x) => x.kind === "sect" && (n.kind === "race" ? x.race === n : x.mix[n.name.toLowerCase()]));
    if (n.kind === "element") members.sort((a, b) => b.mix[n.name.toLowerCase()] - a.mix[n.name.toLowerCase()]);
    box.innerHTML = `<h3 style="color:${n.color}">${esc(n.name)}</h3>
      <p class="muted small">${n.kind === "race" ? `${members.length} sect${members.length === 1 ? "" : "s"} filed under this race (the Roadmap tab files them).` : `Sects with ${esc(n.name.toLowerCase())} heroes, most first.`}</p>
      ${members.map((m) => `<div class="small">${sectLink(m)}${n.kind === "element" ? ` <span class="muted">${m.mix[n.name.toLowerCase()]} of ${m.list.length}</span>` : ""}</div>`).join("")}
      ${bossesOf(n)}
      <p><button data-pick="">Back to all sects</button></p>`;
  }

  // ---- size and the chips ----------------------------------------------------------------------------------------------

  // How big each hero's light should be: by its stars, or by how often it is fielded (the square root, so the most
  // fielded is about five times a hero nobody fields across, not five hundred). The lights grow to it.
  function resize() {
    const u = sizeBy === "usage" ? usage.data : null;
    let top = 1;
    if (u) for (const id of Object.keys(u.by)) top = Math.max(top, u.by[id].fights);
    for (const h of heroes) h.want = u ? 0.9 + 4.6 * Math.sqrt(((u.by[h.id] || {}).fights || 0) / top) : h.byStars;
  }
  function refilter() {
    filtering = Object.values(filters).some((g) => g.size);
    const has = (g, v) => !filters[g].size || filters[g].has(v);
    for (const n of nodes) n.matches = 0;
    for (const h of heroes) {
      h.match = !filtering || (has("element", h.c.element) && has("role", h.role) && has("line", h.line) && has("stars", String(Number(h.c.stars) || 0)));
      if (h.match) h.sect.matches++;
    }
  }
  function drawFilters() {
    const box = root && root.querySelector("#sgfilters");
    if (!box) return;
    const n = filtering ? heroes.filter((h) => h.match).length : 0;
    box.innerHTML = `<span class="muted">Show only</span>` + FILTERS.map(([group, values]) => values.map((v) =>
        `<button class="chip${filters[group].has(v) ? " on" : ""}" data-f="${group}:${v}"${group === "element" ? ` style="color:${ELEMENT_COLOR[v]}"` : ""}>${group === "stars" ? v + "★" : esc(CHIP[v] || v)}</button>`).join("")).join(`<i class="sep"></i>`)
      + (filtering ? `<span class="muted">${n} hero${n === 1 ? "" : "es"}</span><button class="link" data-clear="1">show all</button>` : "");
    if (canvas && gl) fit(); // the row may have wrapped onto another line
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
  // A hero's dot can be picked once the eye is close enough to aim at one; from far off a tap means the sect.
  function hitHero(px, py) {
    let best = null, bd = Infinity;
    for (const h of heroes) {
      const p = h.p;
      if (!p || p.d > 700 || !h.match) continue;
      const reach = Math.max(10, clamp(h.world * p.k * 1.25, 1, 22) + 6), dx = p.x - px, dy = p.y - py;
      if (dx * dx + dy * dy > reach * reach) continue;
      if (p.d < bd) { bd = p.d; best = h; }
    }
    return best;
  }
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function pick(n, hero) { picked = n || null; pickedHero = hero || null; friendsOf(); panel(); }
  function pickHero(h) {
    const s = h.sect;
    // Already at its sect: stay put, so heroes can be picked one after another.
    if (Math.hypot(cam.at.x - s.x, cam.at.y - s.y, cam.at.z - s.z) > 40 || cam.far > 330) journey(s.x, s.y, s.z, 190, 0.4);
    pick(s, h);
    if (!usage.data && !usage.loading) loadUsage();
  }
  function flyTo(n) {
    journey(n.x, n.y, n.z, n.kind === "sect" ? 260 : n.kind === "boss" ? 300 : 520, 0.55); pick(n);
    if (n.kind === "boss" && !usage.data && !usage.loading) loadUsage();
  }
  function home() { journey(0, 0, 0, 1250 * Math.max(1, Math.min(1.5, size.h / Math.max(1, size.w))), 0); }
  const slide = (dx, dy) => { const k = cam.far / eye.lens; flight = null; cam.at.x += (-eye.r.x * dx + eye.u.x * dy) * k; cam.at.y += (-eye.r.y * dx + eye.u.y * dy) * k; cam.at.z += (-eye.r.z * dx + eye.u.z * dy) * k; };
  const reach = (k) => { flight = null; cam.far = clamp(cam.far * k, 25, 5000); };

  function down(e) {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e); pointers.set(e.pointerId, p);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; drag = { pinch: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; return; }
    const hero = hitHero(p.x, p.y);
    drag = { hero, node: hero ? null : hit(p.x, p.y), slide: e.shiftKey || e.button === 2 || e.button === 1, moved: false, from: p };
  }
  function move(e) {
    const p = at(e), was = pointers.get(e.pointerId);
    if (!was) {
      const hero = hitHero(p.x, p.y), n = hero ? null : hit(p.x, p.y);
      if (n !== hover || hero !== hoverHero) { hover = n; hoverHero = hero; canvas.style.cursor = n || hero ? "pointer" : "grab"; }
      return;
    }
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
    else { flight = null; cam.yaw -= dx * 0.006; cam.pitch = clamp(cam.pitch + dy * 0.006, -1.45, 1.45); }
  }
  function up(e) {
    pointers.delete(e.pointerId);
    if (drag && !drag.moved && !drag.pinch) { if (drag.hero) pickHero(drag.hero); else if (drag.node) flyTo(drag.node); else pick(null); }
    if (!pointers.size) drag = null;
  }
  function wheel(e) { e.preventDefault(); reach(Math.exp(e.deltaY * 0.0015)); }

  function fit() {
    if (!canvas) return;
    const r = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1, sharp = Math.min(2, dpr);
    size = { w: Math.max(200, r.width), h: Math.max(200, r.height) };
    canvas.width = Math.round(size.w * dpr); canvas.height = Math.round(size.h * dpr);
    glc.width = Math.round(size.w * sharp); glc.height = Math.round(size.h * sharp);
    targets();
  }

  // ---- the page ------------------------------------------------------------------------------------------------------

  async function mount(el) {
    unmount();
    V = window.Vault; root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Lighting the sects…</p>`;
    let state, roadmap, log, relationships;
    try {
      [state, roadmap, log, relationships] = await Promise.all([
        V.load(), V.api("/api/roadmap").catch(() => ({ races: {} })),
        V.api("/api/log?limit=600").catch(() => ({ entries: [] })),
        V.api("/api/relationships").then(r => r.relationships).catch(() => null),
      ]);
    }
    catch (e) { if (root) root.innerHTML = `<div class="panel center pad">Couldn't draw the mindmap: ${esc(e.message)}</div>`; return; }
    if (root !== el) return;
    root.innerHTML = `<div class="sg">
      <div class="sg-bar">
        <b>Mindmap</b>
        <label class="md-check"><input type="checkbox" data-show="race" checked> Race ties</label>
        <label class="md-check"><input type="checkbox" data-show="element" checked> Element ties</label>
        <label class="md-check"><input type="checkbox" data-show="narration" checked> Narration ties</label>
        <label class="md-check"><input type="checkbox" data-show="boss" checked> Bosses</label>
        <label class="md-check" title="Show biography mentions and recorded relationships"><input type="checkbox" id="sglore"> Lore</label>
        <label class="md-check" title="Include proposed encounters, indirect contacts and parallels"><input type="checkbox" id="sgother" disabled> Proposed &amp; indirect</label>
        <label class="md-check"><input type="checkbox" id="sgturn" checked> Turning</label>
        <label class="md-check" title="A hero's light as big as it is fielded often, in place of its stars (over the days chosen in a hero's or a boss's panel)"><input type="checkbox" id="sguse"> Size by usage</label>
        <select id="sglines" aria-label="Constellation: one kind of tie as sharp lines, and nothing else">
          <option value="">All lights</option><option value="race">Constellation: races</option><option value="element">Constellation: elements</option><option value="narration">Constellation: narration</option>
        </select>
        <input id="sgfind" type="search" placeholder="Find a sect, a hero or a boss" aria-label="Find a sect, a hero or a boss" list="sgnames">
        <datalist id="sgnames"></datalist>
        <button id="sghome">Whole map</button>
        <button id="sgsave">Save picture</button>
      </div>
      <div class="sg-filters" id="sgfilters"></div>
      <div class="sg-body"><div class="sg-stage"><canvas id="sggl" aria-hidden="true"></canvas><canvas id="sgcanvas" tabindex="0" aria-label="The sects in a space you can move through, tied by race, element and narration"></canvas></div><aside id="sgside" class="sg-side"></aside></div>
    </div>`;
    canvas = root.querySelector("#sgcanvas"); ctx = canvas.getContext("2d"); glc = root.querySelector("#sggl");
    let ok = false, why = "";
    try { ok = setUp(); } catch (e) { why = e.message; }
    if (!ok) { unmount(); el.innerHTML = `<div class="panel center pad"><h2>The Mindmap can't be drawn here</h2><p class="muted">It needs WebGL, which this browser didn't give it${why ? `: ${esc(why)}` : ""}.</p></div>`; return; }
    cam = { at: { x: 0, y: 0, z: 0 }, yaw: 0.6, pitch: 0.28, far: 2600 }; flight = null; turning = true; lines = ""; clock = 0; dim = 0;
    drawFilters(); fit(); build(state, roadmap, log, relationships); home(); panel();
    root.querySelector("#sgnames").innerHTML = nodes.filter((n) => n.kind === "sect" || n.kind === "boss").map((n) => `<option value="${esc(n.name)}">`).join("") + heroes.map((h) => `<option value="${esc(h.c.name)}">`).join("");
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
    // The tab's element is every tab's: these must go when the Mindmap does, or its clicks answer on the next tab
    // (a Characters filter is a [data-f] too, and threw here).
    rootEvents = new AbortController();
    root.addEventListener("change", (e) => {
      const key = e.target.dataset && e.target.dataset.show;
      if (key) { show[key] = e.target.checked; heat = 1; }
      if (e.target.id === "sgturn") turning = e.target.checked;
      if (e.target.id === "sglore" || e.target.id === "sgother") {
        loreOn = root.querySelector("#sglore").checked;
        const other = root.querySelector("#sgother");
        other.disabled = !loreOn || missingRegister;
        if (!loreOn) other.checked = false;
        selectLore(other.checked); friendsOf(); panel();
      }
      if (e.target.id === "sguse") { sizeBy = e.target.checked ? "usage" : "stars"; if (e.target.checked && !usage.data && !usage.loading) loadUsage(); else resize(); }
      if (e.target.id === "sglines") lines = e.target.value;
      if (e.target.id === "sgfind") find(e.target.value);
      if (e.target.id === "sgdays") { usage.days = Number(e.target.value) || 7; loadUsage(); }
    }, { signal: rootEvents.signal });
    root.addEventListener("click", (e) => {
      if (e.target.id === "sghome") { home(); pick(null); return; }
      if (e.target.id === "sgsave") { snap = true; return; }
      const fb = e.target.closest("[data-f]");
      if (fb) {
        const [group, v] = fb.dataset.f.split(":");
        if (!filters[group].delete(v)) filters[group].add(v);
        refilter(); drawFilters(); if (!picked) panel();
        return;
      }
      if (e.target.closest("[data-clear]")) { for (const g of Object.values(filters)) g.clear(); refilter(); drawFilters(); if (!picked) panel(); return; }
      const hb = e.target.closest("[data-hero]");
      if (hb) { const h = heroById.get(hb.dataset.hero); if (h) pickHero(h); return; }
      const b = e.target.closest("[data-pick]");
      if (!b) return;
      const n = nodes.find((x) => x.id === b.dataset.pick);
      if (n) flyTo(n); else pick(null);
    }, { signal: rootEvents.signal });
    t0 = performance.now();
    raf = requestAnimationFrame(draw);
  }

  function find(text) {
    const q = String(text || "").trim().toLowerCase();
    if (!q) return;
    const sect = nodes.find((n) => (n.kind === "sect" || n.kind === "boss") && n.name.toLowerCase() === q) || nodes.find((n) => (n.kind === "sect" || n.kind === "boss") && n.name.toLowerCase().startsWith(q));
    const hero = sect ? null : heroes.find((h) => String(h.c.name).toLowerCase() === q) || heroes.find((h) => String(h.c.name).toLowerCase().startsWith(q));
    if (sect) flyTo(sect); else if (hero) pickHero(hero); else V.toast("No sect, hero or boss by that name.", true);
  }

  function unmount() {
    if (raf) cancelAnimationFrame(raf);
    if (resizer) window.removeEventListener("resize", resizer);
    if (keyDown) { window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp); }
    if (rootEvents) { rootEvents.abort(); rootEvents = null; }
    if (gl) { const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext(); }
    raf = 0; resizer = null; keyDown = null; keyUp = null; root = null; canvas = null; ctx = null; glc = null; gl = null; G = null;
    picked = null; hover = null; drag = null; eye = null; flight = null; snap = false; lines = "";
    filters = { element: new Set(), role: new Set(), line: new Set(), stars: new Set() }; filtering = false; sizeBy = "stars";
    pickedHero = null; hoverHero = null; friends = new Map(); friendSects = new Set(); usage = { days: 7, data: null, error: "", loading: false };
    pointers.clear(); held.clear();
    show = { race: true, element: true, narration: true, boss: true };
    loreOn = false; allTies = []; loreLines = []; loreHeroes = new Set(); loreFriends = new Set();
  }

  // `lore` is for the tests: whether the box is ticked, the ties as names, and the heroes left bright.
  window.SectMap = { mount, unmount, lore: () => ({ on: loreOn, ties: loreLines.map((t) => [t.a.c.name, t.b.c.name, t.mutual]), lit: heroes.filter((h) => h.on > 0.5).map((h) => h.c.name) }) };
})();
