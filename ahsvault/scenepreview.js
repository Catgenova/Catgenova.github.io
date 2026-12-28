// Scene preview for AH Vault's Narration editor: plays a scene the way the game
// shows it, on a canvas under the form. The cast stands in its six slots (L1 L2 L3
// from the left edge inward, R1 R2 R3 from the right edge inward), all facing the
// centre: portraits are drawn facing left, so the left side is mirrored. A dialogue
// panel, in the game's colours, sits between L1 and R1, who stand in front beside it;
// L2/R2 stand above and behind them toward the centre, L3/R3 further back. The line types out at 48
// characters a second, as in the game, and the speakers loop portrait_talk until the
// scene moves to the next line; the rest rest on portrait_idle and dim. A
// line's emote (laugh, react, mad) plays its portrait sheet once on the emoter as the
// line begins, then the face goes back to talking or resting. LALL, RALL and ALL
// speak (or emote) as the left side, the right side or everyone. Click the scene,
// or press Space, to finish a line and then go on; Auto-play reads it by itself.
// An optional background (an image URL) is drawn faded to grey behind the cast, for contrast.
//   ScenePreview.mount(box, scene, { character, assetsOf, fileURL, phaseLabel, onClose, background }) → { stop }
(function () {
  "use strict";

  const W = 960, H = 540;
  const CPS = 48;                                     // the game's typing speed (DialogueScene.CharsPerSecond)
  const BUST_W = 232, BUST_H = 300;                   // a front bust's box (its art trimmed to what's drawn)
  // The dialogue panel runs from L1's middle to R1's, behind them; its text keeps clear of them.
  const PANEL_Y = 384, PANEL_H = 140, TEXT_GAP = 22;
  // Each slot's depth: L1/R1 in front, flush with the screen's edge and over the panel; L2/R2 above,
  // behind them and the panel, toward the centre; L3/R3 further on and further back. Each row
  // overlaps the one in front of it by about two fifths of that one's width. z is the draw order.
  const ROW = { 1: { bottom: H, scale: 1, z: 3 }, 2: { bottom: 418, scale: 0.84, z: 2 }, 3: { bottom: 366, scale: 0.7, z: 1 } };
  const POS = Object.fromEntries(["L", "R"].flatMap((s) => [1, 2, 3].map((n) => [s + n, ROW[n]])));
  const OVERLAP = 0.42;
  // The game's Text size settings (MenuUI.TextSizes); the preview remembers the one picked.
  const TEXT_SIZES = [["Small", 0.9], ["Normal", 1], ["Large", 1.12], ["Larger", 1.24]];
  const SIZE_KEY = "ahsvault.previewTextSize";
  const SLOTS = ["L1", "L2", "L3", "R1", "R2", "R3"];
  const FACES = ["portrait_idle", "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad"];
  const GROUP = { LALL: "left", RALL: "right", ALL: "all" };
  const INK = "#efe8ff", GOLD = "#f0c878", LILAC = "#b8a8e0", PANEL = "rgba(26,18,46,0.3)", EDGE = "rgba(240,200,120,0.55)";

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const loadImage = (url) => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = url; });
  const initials = (name) => String(name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  // The part of a sheet's frames that has paint on it (all frames together), so a bust can stand
  // flush with the edge however much empty margin its art has. The whole frame if it can't be read.
  function trimOf(img, m) {
    const fw = m.frameWidth, fh = m.frameHeight;
    try {
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      let x0 = fw, y0 = fh, x1 = -1, y1 = -1;
      for (let y = 0; y < img.height; y += 2) for (let x = 0; x < img.width; x += 2) {
        if (d[(y * img.width + x) * 4 + 3] < 24) continue;
        const fx = x % fw, fy = y % fh;
        if (fx < x0) x0 = fx; if (fx > x1) x1 = fx; if (fy < y0) y0 = fy; if (fy > y1) y1 = fy;
      }
      if (x1 < 0) return { x: 0, y: 0, w: fw, h: fh };
      x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2);
      return { x: x0, y: y0, w: Math.min(fw, x1 + 3) - x0, h: Math.min(fh, y1 + 3) - y0 };
    } catch (e) { return { x: 0, y: 0, w: fw, h: fh }; }
  }
  const joinNames = (names) => names.length <= 1 ? (names[0] || "") : names.slice(0, -1).join(", ") + " & " + names[names.length - 1];

  function mount(box, scene, h) {
    const filled = SLOTS.filter((k) => scene.slots[k]);
    const lines = scene.lines;
    box.innerHTML = `
      <div class="sp-head"><h2 class="section">Preview · Stage ${esc(scene.stage || "?")} · ${esc(h.phaseLabel[scene.phase] || "")}</h2>
        <span class="spacer"></span><span class="sp-count small muted"></span></div>
      <canvas class="sp-canvas" tabindex="0" aria-label="Scene preview: click or press Space to go on"></canvas>
      <div class="row sp-controls">
        <button type="button" data-act="restart">⟲ Restart</button>
        <button type="button" data-act="prev">◀ Back</button>
        <button type="button" data-act="next">Next ▶</button>
        <label class="sp-auto"><input type="checkbox" data-act="auto"> Auto-play</label>
        <label class="sp-auto">Text <select data-size aria-label="Text size, as in the game's settings">${TEXT_SIZES.map(([n], i) => `<option value="${i}">${n}</option>`).join("")}</select></label>
        <span class="spacer"></span>
        <span class="small muted sp-hint">Click the scene or press Space to go on</span>
        <button type="button" data-act="close">Close</button></div>`;
    const canvas = box.querySelector("canvas"), ctx = canvas.getContext("2d");
    const count = box.querySelector(".sp-count"), autoBox = box.querySelector("[data-act=auto]"), sizeBox = box.querySelector("[data-size]");
    let sizeIx = 1;
    try { const v = localStorage.getItem(SIZE_KEY); if (v !== null && TEXT_SIZES[Number(v)]) sizeIx = Number(v); } catch (e) { /* private mode */ }
    sizeBox.value = String(sizeIx);
    sizeBox.onchange = () => { sizeIx = Number(sizeBox.value) || 0; try { localStorage.setItem(SIZE_KEY, String(sizeIx)); } catch (e) { /* ignore */ } };
    let cut = false; // the current line doesn't fit the panel at this text size
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr;

    let bg = null;
    if (h.background) loadImage(h.background).then((img) => { bg = img; }).catch(() => {});

    // Each slot's faces: { portrait_idle: { img, meta }, ... }, filled in as the art loads.
    // A slot's sheets of one frame size share one trim (the union of theirs), so the bust doesn't
    // shift as it goes from idle to talking to a mood.
    const art = {};
    const sheetOf = (k, img, meta) => {
      const size = meta.frameWidth + "x" + meta.frameHeight, t = trimOf(img, meta), u = art[k].trims[size];
      art[k].trims[size] = !u ? t : (() => {
        const x = Math.min(u.x, t.x), y = Math.min(u.y, t.y);
        return { x, y, w: Math.max(u.x + u.w, t.x + t.w) - x, h: Math.max(u.y + u.h, t.y + t.h) - y };
      })();
      return { img, meta, size };
    };
    for (const k of filled) {
      const name = scene.slots[k];
      art[k] = { name, faces: {}, still: null, trims: {} };
      const c = h.character(name);
      if (!c) continue;
      const a = h.assetsOf(c.id);
      for (const f of FACES) {
        const s = a[f] && a[f].sheet;
        if (s && s.meta && s.meta.frameWidth) h.fileURL(s).then(loadImage).then((img) => { art[k].faces[f] = sheetOf(k, img, s.meta); }).catch(() => {});
      }
      // No portrait sheets: the old single portrait, or the battle idle, stands in.
      const old = a.portrait && (a.portrait.portrait || a.portrait.sheet);
      const idle = a.idle && a.idle.sheet;
      if (old) h.fileURL(old).then(loadImage).then((img) => { art[k].still = sheetOf(k, img, old.meta && old.meta.frameWidth ? old.meta : { frames: 1, columns: 1, frameWidth: img.width, frameHeight: img.height, fps: 1 }); }).catch(() => {});
      else if (idle && idle.meta && idle.meta.frameWidth) h.fileURL(idle).then(loadImage).then((img) => { art[k].still = sheetOf(k, img, idle.meta); }).catch(() => {});
    }
    // A sheet's trimmed frame, and the scale that fits it in slot k's box.
    const fit = (k, sheet) => {
      const t = art[k].trims[sheet.size] || { x: 0, y: 0, w: sheet.meta.frameWidth, h: sheet.meta.frameHeight };
      return { t, s: Math.min(BUST_W / t.w, BUST_H / t.h) * POS[k].scale };
    };
    const restSheet = (k) => art[k] && (art[k].faces.portrait_idle || art[k].faces.portrait_talk || art[k].still);
    // How wide slot k stands (at rest, so speaking doesn't move the row behind).
    const widthOf = (k) => {
      const sh = restSheet(k);
      if (sh) { const { t, s } = fit(k, sh); return t.w * s; }
      return (art[k] ? 136 : 150) * POS[k].scale; // the initials token, or room kept for an empty slot
    };
    // Each slot's centre: L1 flush with the edge, each row behind overlapping the one in front by two fifths.
    function layout() {
      const out = {};
      for (const side of ["L", "R"]) {
        const w1 = widthOf(side + 1), w2 = widthOf(side + 2), w3 = widthOf(side + 3);
        const x1 = w1 / 2, x2 = w1 * (1 - OVERLAP) + w2 / 2, x3 = x2 + w2 * (0.5 - OVERLAP) + w3 / 2;
        const put = (x) => side === "L" ? x : W - x;
        out[side + 1] = { x: put(x1), w: w1 }; out[side + 2] = { x: put(x2), w: w2 }; out[side + 3] = { x: put(x3), w: w3 };
      }
      return out;
    }

    // Who a speaker or emoter value means: one character's slots, a side, or everyone.
    const slotsOf = (who) => {
      if (!who) return [];
      if (GROUP[who] === "all") return filled;
      if (GROUP[who] === "left") return filled.filter((k) => k[0] === "L");
      if (GROUP[who] === "right") return filled.filter((k) => k[0] === "R");
      return filled.filter((k) => scene.slots[k] === who);
    };
    const nameOf = (l) => {
      if (!l.speaker) return "";
      if (GROUP[l.speaker] === "all") return "Everyone";
      if (GROUP[l.speaker]) return joinNames([...new Set(slotsOf(l.speaker).map((k) => scene.slots[k]))]) || (GROUP[l.speaker] === "left" ? "Left side" : "Right side");
      return l.speaker;
    };

    let index = 0, shown = 0, lineStart = performance.now(), doneAt = 0, raf = 0, stopped = false, last = performance.now();
    const typing = () => index < lines.length && shown < lines[index].text.length;
    const begin = (i) => { index = Math.max(0, Math.min(lines.length, i)); shown = 0; lineStart = performance.now(); doneAt = 0; };
    const tap = () => {
      if (index >= lines.length) return;
      if (typing()) { shown = lines[index].text.length; return; }
      begin(index + 1);
    };

    function frameOf(sheet, t, once) {
      const m = sheet.meta, n = Math.max(1, m.frames || 1), fps = m.fps || 12;
      const i = once ? Math.min(n - 1, Math.floor(t * fps)) : Math.floor(t * fps) % n;
      return [(i % (m.columns || 1)) * m.frameWidth, Math.floor(i / (m.columns || 1)) * m.frameHeight, m.frameWidth, m.frameHeight];
    }
    const lengthOf = (sheet) => Math.max(1, sheet.meta.frames || 1) / (sheet.meta.fps || 12);

    function drawBust(k, place, now, l, speaking, emoting) {
      const a = art[k], right = k[0] === "R";
      const t = (now - lineStart) / 1000, faces = a.faces;
      const mood = emoting && l.emote && faces["portrait_" + l.emote];
      const inMood = emoting && l.emote && t < (mood ? lengthOf(mood) : 0.9);
      let sheet, once = false, sheetT = now / 1000;
      if (inMood && mood) { sheet = mood; once = true; sheetT = t; }
      else if (speaking && faces.portrait_talk) sheet = faces.portrait_talk; // talks until the next line
      else sheet = faces.portrait_idle || faces.portrait_talk || a.still;
      // Without a sheet for it, a mood or talking shows as motion: a bob, a shake, a jump.
      let dx = 0, dy = 0;
      if (inMood && !mood) {
        if (l.emote === "laugh") dy = -Math.abs(Math.sin(t * 14)) * 8;
        else if (l.emote === "mad") dx = Math.sin(t * 50) * 4;
        else dy = -Math.max(0, Math.sin(Math.min(1, t / 0.35) * Math.PI)) * 16;
      } else if (speaking && !faces.portrait_talk) dy = -Math.abs(Math.sin(now / 90)) * 4;

      const lit = speaking || emoting || !l || !l.speaker;
      const p = POS[k], front = p.z === 3;
      const lift = speaking && !front ? 8 : 0; // the front row stays on the screen's bottom edge
      let cx = place.x + dx;
      const bottom = p.bottom - lift + dy;
      ctx.save();
      // Back rows sit a little in the haze even when lit; the unlit dim.
      const depth = front ? 1 : p.z === 2 ? 0.9 : 0.8;
      ctx.filter = lit ? (depth < 1 ? `brightness(${depth})` : "none") : `brightness(${0.5 * depth}) saturate(0.7)`;
      let top = bottom - 150 * p.scale;
      if (sheet) {
        const [fx, fy] = frameOf(sheet, sheetT, once);
        const { t: tr, s: s0 } = fit(k, sheet), s = s0 * (speaking ? 1.06 : 1);
        const dw = tr.w * s, dh = tr.h * s;
        top = bottom - dh;
        if (front) cx = (right ? W - dw / 2 : dw / 2) + dx; // flush with the edge, even when it grows to speak
        ctx.translate(cx, bottom);
        if (!right) ctx.scale(-1, 1); // portraits face left: the left side turns to face the centre
        ctx.drawImage(sheet.img, fx + tr.x, fy + tr.y, tr.w, tr.h, -dw / 2, -dh, dw, dh);
      } else {
        // No art yet: a token with the character's initials.
        ctx.fillStyle = "#3a2b63"; ctx.strokeStyle = GOLD; ctx.lineWidth = 3;
        const r = 62 * p.scale, cy = bottom - 150 * p.scale;
        top = cy - r;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = INK; ctx.font = `bold ${Math.round(42 * p.scale)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(initials(a.name), cx, cy);
      }
      ctx.restore();
    }

    function wrap(text, width) {
      const out = [];
      for (const para of String(text).split("\n")) {
        let line = "";
        for (const word of para.split(/\s+/)) {
          const tryLine = line ? line + " " + word : word;
          if (ctx.measureText(tryLine).width > width && line) { out.push(line); line = word; } else line = tryLine;
        }
        out.push(line);
      }
      return out;
    }

    function draw(now) {
      cut = false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // The backdrop: a dusk sky and a lit floor.
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#241a44"); sky.addColorStop(0.62, "#140d28"); sky.addColorStop(1, "#08050f");
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
      if (bg) {
        // The environment, covering the scene, faded to grey so the cast stands out against it.
        const sc = Math.max(W / bg.width, H / bg.height), bw = bg.width * sc, bh = bg.height * sc;
        ctx.save(); ctx.filter = "grayscale(1) brightness(0.55) contrast(0.85)"; ctx.globalAlpha = 0.7;
        ctx.drawImage(bg, (W - bw) / 2, (H - bh) / 2, bw, bh); ctx.restore();
      }
      const glow = ctx.createRadialGradient(W / 2, PANEL_Y - 20, 30, W / 2, PANEL_Y - 20, W * 0.6);
      glow.addColorStop(0, "rgba(240,200,120,0.18)"); glow.addColorStop(1, "rgba(240,200,120,0)");
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = GOLD; ctx.font = "bold 22px Georgia, serif"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      ctx.fillText(h.heading || `Stage ${scene.stage || "?"} · ${h.phaseLabel[scene.phase] || ""}`, W / 2, 36, W - 160);

      const l = lines[index];
      const speak = l ? new Set(slotsOf(l.speaker)) : new Set();
      const emote = l && l.emote ? new Set(slotsOf(l.emoter || l.speaker)) : new Set();
      // Back to front: L3/R3, then L2/R2, then the see-through panel, then L1/R1 over its ends.
      const lay = layout();
      const row = (z) => filled.filter((k) => POS[k].z === z).forEach((k) => drawBust(k, lay[k], now, l || {}, speak.has(k), emote.has(k)));
      row(1); row(2);
      if (!filled.length) {
        ctx.fillStyle = LILAC; ctx.font = "18px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("Place characters in the dialogue slots to see them here.", W / 2, 200);
      }

      // The dialogue panel, from L1's middle to R1's; its text keeps clear of them (as they grow to speak, too).
      const px = lay.L1.x, py = PANEL_Y, pw = lay.R1.x - lay.L1.x, ph = PANEL_H;
      const tx0 = lay.L1.w * 1.06 + TEXT_GAP, tx1 = W - lay.R1.w * 1.06 - TEXT_GAP, tw = tx1 - tx0;
      ctx.fillStyle = PANEL; ctx.strokeStyle = EDGE; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 14); ctx.fill(); ctx.stroke();
      row(3);
      // The text over a see-through panel: a dark halo keeps it readable over the busts behind.
      ctx.shadowColor = "rgba(0,0,0,0.9)"; ctx.shadowBlur = 6;
      if (!l) {
        ctx.fillStyle = INK; ctx.font = "italic 22px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText(lines.length ? "End of scene" : "No lines yet: write some above.", W / 2, py + 62);
        if (lines.length) { ctx.fillStyle = LILAC; ctx.font = "16px system-ui, sans-serif"; ctx.fillText("Restart to play it again", W / 2, py + 92); }
      } else {
        // The speaker's name in gold along the panel's top, as in the game, on the speaker's side.
        const who = nameOf(l);
        const onRight = speak.size > 0 && [...speak].every((k) => k[0] === "R");
        const k = TEXT_SIZES[sizeIx][1];
        if (who) {
          ctx.font = `bold ${Math.round(20 * k)}px system-ui, sans-serif`; ctx.fillStyle = GOLD; ctx.textBaseline = "alphabetic";
          ctx.textAlign = onRight ? "right" : "left";
          ctx.fillText(who, onRight ? tx1 : tx0, py + 30);
        }
        ctx.font = (l.speaker ? "" : "italic ") + `${Math.round(20 * k)}px system-ui, sans-serif`; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
        ctx.fillStyle = INK;
        // As many rows as fit above the "tap" mark; a line needing more is cut off, and says so.
        const rowH = Math.round(24 * k), y0 = py + (who ? Math.round(30 * k) + rowH + 4 : rowH + 16);
        const fit = Math.max(1, Math.floor((py + ph - 30 - y0) / rowH) + 1);
        cut = wrap(l.text, tw).length > fit;
        wrap(l.text.slice(0, Math.floor(shown)), tw).slice(0, fit).forEach((r, i) => ctx.fillText(r, tx0, y0 + i * rowH));
        if (cut) {
          ctx.shadowColor = "transparent";
          ctx.fillStyle = "#c0392b"; ctx.beginPath(); ctx.roundRect(tx0 - 4, py + ph - 30, 154, 22, 8); ctx.fill();
          ctx.fillStyle = "#fff"; ctx.font = "bold 13px system-ui, sans-serif"; ctx.fillText("✂ Cut off: too long", tx0 + 6, py + ph - 14);
          ctx.shadowColor = "rgba(0,0,0,0.9)";
        }
        if (!typing()) {
          ctx.fillStyle = LILAC; ctx.font = "15px system-ui, sans-serif"; ctx.textAlign = "right";
          ctx.fillText(index + 1 < lines.length ? "tap ›" : "end ›", tx1, py + ph - 14);
        }
      }
      ctx.shadowColor = "transparent"; ctx.shadowBlur = 0;
    }

    function tick(now) {
      if (stopped || !canvas.isConnected) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (typing()) shown = Math.min(lines[index].text.length, shown + dt * CPS);
      else if (index < lines.length) {
        if (!doneAt) doneAt = now;
        // Auto-play: a beat to read it, longer for long lines.
        if (autoBox.checked && now - doneAt > 900 + Math.min(2200, lines[index].text.length * 22)) begin(index + 1);
      }
      canvas.dataset.typing = String(typing());
      count.textContent = lines.length ? `Line ${Math.min(index + 1, lines.length)} of ${lines.length}${cut && index < lines.length ? " · cut off" : ""}` : "";
      draw(now);
      raf = requestAnimationFrame(tick);
    }

    canvas.addEventListener("click", () => { tap(); canvas.focus(); });
    canvas.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") { e.preventDefault(); tap(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); begin(index - 1); }
    });
    const stop = () => { stopped = true; cancelAnimationFrame(raf); };
    box.querySelector(".sp-controls").addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]") && e.target.closest("[data-act]").dataset.act;
      if (act === "restart") begin(0);
      else if (act === "prev") begin(index - 1);
      else if (act === "next") tap();
      else if (act === "close") { stop(); if (h.onClose) h.onClose(); }
    });
    raf = requestAnimationFrame(tick);
    canvas.focus({ preventScroll: true });
    return { stop };
  }

  window.ScenePreview = { mount };
})();
