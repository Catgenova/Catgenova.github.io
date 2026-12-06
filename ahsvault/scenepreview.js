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
//   ScenePreview.mount(box, scene, { character, assetsOf, fileURL, phaseLabel, onClose }) → { stop }
(function () {
  "use strict";

  const W = 960, H = 540;
  const CPS = 48;                                     // the game's typing speed (DialogueScene.CharsPerSecond)
  const BUST_W = 232, BUST_H = 300;                   // a front bust's box
  // The dialogue panel, padded so a front bust stands on either side of it.
  const PANEL_X = 220, PANEL_Y = 382, PANEL_W = W - 2 * PANEL_X, PANEL_H = 140;
  // Where each slot stands: L1/R1 in front beside the panel; L2/R2 above, behind and toward the centre;
  // L3/R3 further on and further back. z is the draw order; the panel comes after z 2, before z 3.
  const LEFT = { 1: { x: 108, bottom: H - 4, scale: 1, z: 3 }, 2: { x: 236, bottom: 404, scale: 0.84, z: 2 }, 3: { x: 346, bottom: 340, scale: 0.7, z: 1 } };
  const POS = Object.fromEntries(["L", "R"].flatMap((s) => [1, 2, 3].map((n) => [s + n, { ...LEFT[n], x: s === "L" ? LEFT[n].x : W - LEFT[n].x }])));
  const SLOTS = ["L1", "L2", "L3", "R1", "R2", "R3"];
  const FACES = ["portrait_idle", "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad"];
  const GROUP = { LALL: "left", RALL: "right", ALL: "all" };
  const MOOD_MARK = { laugh: "ha!", react: "!?", mad: "#!" };
  const INK = "#efe8ff", GOLD = "#f0c878", LILAC = "#b8a8e0", PANEL = "rgba(26,18,46,0.97)";

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const loadImage = (url) => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = url; });
  const initials = (name) => String(name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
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
        <span class="spacer"></span>
        <span class="small muted sp-hint">Click the scene or press Space to go on</span>
        <button type="button" data-act="close">Close</button></div>`;
    const canvas = box.querySelector("canvas"), ctx = canvas.getContext("2d");
    const count = box.querySelector(".sp-count"), autoBox = box.querySelector("[data-act=auto]");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr;

    // Each slot's faces: { portrait_idle: { img, meta }, ... }, filled in as the art loads.
    const art = {};
    for (const k of filled) {
      const name = scene.slots[k];
      art[k] = { name, faces: {}, still: null };
      const c = h.character(name);
      if (!c) continue;
      const a = h.assetsOf(c.id);
      for (const f of FACES) {
        const s = a[f] && a[f].sheet;
        if (s && s.meta && s.meta.frameWidth) h.fileURL(s).then(loadImage).then((img) => { art[k].faces[f] = { img, meta: s.meta }; }).catch(() => {});
      }
      // No portrait sheets: the old single portrait, or the battle idle, stands in.
      const old = a.portrait && (a.portrait.portrait || a.portrait.sheet);
      const idle = a.idle && a.idle.sheet;
      if (old) h.fileURL(old).then(loadImage).then((img) => { art[k].still = { img, meta: old.meta && old.meta.frameWidth ? old.meta : { frames: 1, columns: 1, frameWidth: img.width, frameHeight: img.height, fps: 1 } }; }).catch(() => {});
      else if (idle && idle.meta && idle.meta.frameWidth) h.fileURL(idle).then(loadImage).then((img) => { art[k].still = { img, meta: idle.meta }; }).catch(() => {});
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

    function drawBust(k, now, l, speaking, emoting) {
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
      const p = POS[k], lift = speaking ? 8 : 0;
      const cx = p.x + dx, bottom = p.bottom - lift + dy;
      ctx.save();
      // Back rows sit a little in the haze even when lit; the unlit dim.
      const depth = p.z === 3 ? 1 : p.z === 2 ? 0.9 : 0.8;
      ctx.filter = lit ? (depth < 1 ? `brightness(${depth})` : "none") : `brightness(${0.5 * depth}) saturate(0.7)`;
      let top = bottom - 150 * p.scale;
      if (sheet) {
        const [sx, sy, sw, sh] = frameOf(sheet, sheetT, once);
        const s = Math.min(BUST_W / sw, BUST_H / sh) * p.scale * (speaking ? 1.06 : 1);
        const dw = sw * s, dh = sh * s;
        top = bottom - dh;
        ctx.translate(cx, bottom);
        if (!right) ctx.scale(-1, 1); // portraits face left: the left side turns to face the centre
        ctx.drawImage(sheet.img, sx, sy, sw, sh, -dw / 2, -dh, dw, dh);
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
      // The slot over the bust's head, and the mood's mark beside it.
      ctx.save();
      ctx.font = "12px ui-monospace, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      ctx.fillStyle = lit ? LILAC : "rgba(184,168,224,0.45)";
      ctx.fillText(`${k} · ${a.name}`, p.x, Math.max(62, top - 6));
      // The mark stays up for the whole line, so the writer sees who emotes even after the sheet has played.
      if (emoting && l.emote) {
        const bx = p.x + (right ? -1 : 1) * 62 * p.scale, by = Math.max(70, top + 24) + Math.sin(t * 8) * 2;
        ctx.fillStyle = l.emote === "mad" ? "#c0392b" : l.emote === "laugh" ? "#e6b422" : "#6a8fe0";
        ctx.beginPath(); ctx.roundRect(bx - 24, by - 16, 48, 30, 12); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.font = "bold 16px system-ui, sans-serif"; ctx.textBaseline = "middle";
        ctx.fillText(MOOD_MARK[l.emote], bx, by - 1);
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
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // The backdrop: a dusk sky and a lit floor.
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#241a44"); sky.addColorStop(0.62, "#140d28"); sky.addColorStop(1, "#08050f");
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
      const glow = ctx.createRadialGradient(W / 2, PANEL_Y - 20, 30, W / 2, PANEL_Y - 20, W * 0.6);
      glow.addColorStop(0, "rgba(240,200,120,0.18)"); glow.addColorStop(1, "rgba(240,200,120,0)");
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = GOLD; ctx.font = "bold 22px Georgia, serif"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      ctx.fillText(`Stage ${scene.stage || "?"} · ${h.phaseLabel[scene.phase] || ""}`, W / 2, 36);

      const l = lines[index];
      const speak = l ? new Set(slotsOf(l.speaker)) : new Set();
      const emote = l && l.emote ? new Set(slotsOf(l.emoter || l.speaker)) : new Set();
      // Back to front: L3/R3, then L2/R2, then the panel over their feet, then L1/R1 beside it.
      const row = (z) => filled.filter((k) => POS[k].z === z).forEach((k) => drawBust(k, now, l || {}, speak.has(k), emote.has(k)));
      row(1); row(2);
      if (!filled.length) {
        ctx.fillStyle = LILAC; ctx.font = "18px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("Place characters in the dialogue slots to see them here.", W / 2, 200);
      }

      // The dialogue panel, between the front busts.
      const px = PANEL_X, py = PANEL_Y, pw = PANEL_W, ph = PANEL_H;
      ctx.fillStyle = PANEL; ctx.strokeStyle = GOLD; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 14); ctx.fill(); ctx.stroke();
      row(3);
      if (!l) {
        ctx.fillStyle = INK; ctx.font = "italic 22px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText(lines.length ? "End of scene" : "No lines yet: write some above.", W / 2, py + 62);
        if (lines.length) { ctx.fillStyle = LILAC; ctx.font = "16px system-ui, sans-serif"; ctx.fillText("Restart to play it again", W / 2, py + 92); }
      } else {
        // The speaker's name in gold along the panel's top, as in the game, on the speaker's side.
        const who = nameOf(l);
        const onRight = speak.size > 0 && [...speak].every((k) => k[0] === "R");
        if (who) {
          ctx.font = "bold 20px system-ui, sans-serif"; ctx.fillStyle = GOLD; ctx.textBaseline = "alphabetic";
          ctx.textAlign = onRight ? "right" : "left";
          ctx.fillText(who, onRight ? px + pw - 24 : px + 24, py + 30);
        }
        ctx.font = (l.speaker ? "" : "italic ") + "20px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
        ctx.fillStyle = INK;
        const rows = wrap(l.text.slice(0, Math.floor(shown)), pw - 48);
        const y0 = who ? py + 58 : py + 40;
        rows.slice(0, who ? 3 : 4).forEach((r, i) => ctx.fillText(r, px + 24, y0 + i * 24));
        if (!typing()) {
          ctx.fillStyle = LILAC; ctx.font = "15px system-ui, sans-serif"; ctx.textAlign = "right";
          ctx.fillText(index + 1 < lines.length ? "tap ›" : "end ›", px + pw - 20, py + ph - 14);
        }
      }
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
      count.textContent = lines.length ? `Line ${Math.min(index + 1, lines.length)} of ${lines.length}` : "";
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
