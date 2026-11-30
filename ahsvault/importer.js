// AH Vault importer: brings the heroes from the ahsummoners game repo into
// the vault. The list (import/ahsummoners.json) is made by
// _source/ahsvault-import/ from the game's own hero data: name, element,
// stars, sect, and each animation sheet with its frame count and speed.
//
// It runs in the browser of whoever is signed in: sheets are fetched from
// the public GitHub repo, framed and previewed exactly like a hand upload,
// and saved through the Worker. Re-running is safe: characters that exist
// (same name) are reused, and slots that already have a sheet are skipped.
(function () {
  "use strict";
  const LIST = "import/ahsummoners.json";
  const PARALLEL = 3;
  const BATCH = 25;
  const SLOT_LABEL = { idle: "Idle", idle1: "Idle 1", idle2: "Idle 2", skill1: "Skill 1", skill2: "Skill 2", skill3: "Skill 3", death: "Death" };

  let V, root = null;
  const job = { state: "idle", plan: null, list: null, done: 0, total: 0, created: 0, filled: 0, uploaded: 0, skipped: 0, failed: [], log: [], stop: false, startedAt: 0 };
  let wake = null;

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (t, err) => { job.log.push({ t, err, at: new Date() }); if (job.log.length > 400) job.log.shift(); draw(); };

  async function mount(el) {
    V = window.Vault;
    root = el;
    if (job.state === "idle" || job.state === "ready" || job.state === "done") {
      root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Reading the hero list…</p>`;
      try { await plan(); } catch (e) { root.innerHTML = `<div class="panel center pad"><h2>Couldn't read the hero list</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    }
    draw();
  }

  // What would happen, given what the vault already holds.
  async function plan() {
    const list = job.list || (job.list = await fetch(LIST, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error("import list missing (" + r.status + ")"); return r.json(); }));
    const st = await V.load(true);
    const byName = new Map(st.characters.map((c) => [c.name.toLowerCase(), c]));
    const heroes = list.heroes.map((h) => {
      const c = byName.get(h.name.toLowerCase()) || null;
      const have = c ? V.assetsOf(c.id) : {};
      const todo = h.files.filter((f) => !(have[f.slot] && have[f.slot].sheet));
      const fill = c ? ["element", "stars", "sect"].filter((k) => !c[k] && h[k]) : [];
      return { h, c, todo, fill };
    });
    job.plan = {
      heroes,
      create: heroes.filter((x) => !x.c),
      update: heroes.filter((x) => x.c && x.fill.length),
      sheets: heroes.reduce((n, x) => n + x.todo.length, 0),
      already: heroes.reduce((n, x) => n + x.h.files.length - x.todo.length, 0),
    };
    if (job.state === "idle" || job.state === "done") job.state = "ready";
  }

  function draw() {
    if (!root || !root.isConnected) return;
    const p = job.plan, list = job.list;
    if (!p) return;
    const running = job.state === "running" || job.state === "stopping";
    const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
    const eta = running && job.done > 3 ? Math.round(((Date.now() - job.startedAt) / job.done) * (job.total - job.done) / 60000) : null;
    const nothing = !p.create.length && !p.update.length && !p.sheets;
    root.innerHTML = `
      <div class="head"><a href="#/" class="btn">← Characters</a><h1>Import heroes</h1></div>
      <div class="panel" style="max-width:820px">
        <p>From <a href="${esc(list.source)}" target="_blank" rel="noopener">ahsummoners</a> (commit <code>${esc(String(list.commit).slice(0, 7))}</code>):
          <b>${list.heroes.length}</b> heroes, <b>${list.heroes.reduce((n, h) => n + h.files.length, 0)}</b> animation sheets, with element, stars and sect.
          Portraits are left empty.</p>
        <div class="grid2" style="margin:.6rem 0">
          <div class="note">New characters to create: <b>${p.create.length}</b></div>
          <div class="note">Existing ones to fill in (empty element/stars/sect only): <b>${p.update.length}</b></div>
          <div class="note">Sheets to upload: <b>${p.sheets}</b></div>
          <div class="note">Sheets already in the vault (skipped): <b>${p.already}</b></div>
        </div>
        ${job.state === "ready" ? (nothing
          ? `<p class="muted">Everything on the list is already in the vault.</p>`
          : `<p class="small muted">Keep this tab open while it runs (about ${Math.max(2, Math.round(p.sheets * 3 / PARALLEL / 60 + p.create.length / 20))} minutes). Stopping is safe: running it again carries on where it left off.</p>
             <div class="row end"><button class="primary" id="go">Start import</button></div>`) : ""}
        ${running || job.state === "done" ? `
          <div class="bar" style="height:10px;margin:.8rem 0 .4rem"><i style="width:${pct}%"></i></div>
          <div class="row small"><b>${job.done} / ${job.total}</b><span class="muted">${job.state === "done" ? "finished" : job.state === "stopping" ? "stopping after the current sheets…" : eta !== null ? "about " + eta + " min left" : "working…"}</span>
            <span class="spacer"></span><span>${job.created} created · ${job.filled} filled in · ${job.uploaded} sheets · ${job.failed.length} failed</span></div>
          <div class="row end" style="margin-top:.6rem">
            ${running ? `<button id="stop" ${job.state === "stopping" ? "disabled" : ""}>Stop</button>` : `<button id="again">${job.failed.length ? "Retry what failed" : "Check again"}</button><a class="btn primary" href="#/">See characters</a>`}
          </div>` : ""}
        ${job.failed.length ? `<h3 style="margin-top:1rem">Failed</h3><ul class="small">${job.failed.slice(-50).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
        ${job.log.length ? `<h3 style="margin-top:1rem">Log</h3><div class="small" style="max-height:260px;overflow:auto;background:var(--panel-2);border-radius:8px;padding:.5rem .7rem">
          ${job.log.slice(-120).reverse().map((l) => `<div${l.err ? ' style="color:var(--danger)"' : ""}>${esc(l.at.toLocaleTimeString())} · ${esc(l.t)}</div>`).join("")}</div>` : ""}
      </div>`;
    const go = root.querySelector("#go"); if (go) go.onclick = start;
    const stop = root.querySelector("#stop"); if (stop) stop.onclick = () => { job.stop = true; job.state = "stopping"; draw(); };
    const again = root.querySelector("#again"); if (again) again.onclick = async () => { job.state = "idle"; job.failed = []; job.log = []; await plan(); draw(); };
  }

  const guard = (e) => { e.preventDefault(); e.returnValue = ""; };

  async function start() {
    const p = job.plan;
    Object.assign(job, { state: "running", stop: false, done: 0, created: 0, filled: 0, uploaded: 0, skipped: 0, failed: [], log: [], startedAt: Date.now() });
    job.total = p.create.length + p.update.length + p.sheets;
    window.addEventListener("beforeunload", guard);
    try { wake = navigator.wakeLock ? await navigator.wakeLock.request("screen") : null; } catch { wake = null; }
    draw();
    try {
      // 1. Characters, in batches (one Sheet read and write per batch).
      for (let i = 0; i < p.create.length && !job.stop; i += BATCH) {
        const chunk = p.create.slice(i, i + BATCH);
        const res = await retry(() => V.api("/api/characters/batch", { method: "POST",
          json: { characters: chunk.map((x) => ({ name: x.h.name, element: x.h.element, stars: x.h.stars, sect: x.h.sect })) } }), "create characters");
        if (res) {
          for (const c of res.characters) {
            const x = chunk.find((y) => y.h.name.toLowerCase() === c.name.toLowerCase());
            if (x) x.c = c;
            log(`Created ${c.id} ${c.name}`);
          }
          for (const s of res.skipped) { job.failed.push(`${s.name}: ${s.reason}`); log(`${s.name}: ${s.reason}`, true); }
          job.created += res.characters.length;
        } else for (const x of chunk) job.failed.push(`${x.h.name}: not created`);
        job.done += chunk.length;
        draw();
      }
      for (const x of p.update) {
        if (job.stop) break;
        const body = Object.fromEntries(x.fill.map((k) => [k, x.h[k]]));
        const ok = await retry(() => V.api("/api/characters/" + x.c.id, { method: "PUT", json: body }), "update " + x.h.name);
        if (ok) { job.filled++; log(`Filled in ${x.fill.join(", ")} for ${x.c.name}`); }
        job.done++; draw();
        await sleep(1200); // Sheets: ~60 writes a minute
      }

      // 2. Sheets, a few heroes at a time; one hero's slots in order.
      const queue = p.heroes.filter((x) => x.todo.length);
      const worker = async () => {
        while (queue.length && !job.stop) {
          const x = queue.shift();
          if (!x.c) { job.done += x.todo.length; job.failed.push(`${x.h.name}: no character, sheets skipped`); continue; }
          for (const f of x.todo) {
            if (job.stop) break;
            const ok = await retry(() => uploadSheet(x.c, x.h, f, list()), `${x.h.name} ${f.slot}`);
            if (ok) { job.uploaded++; log(`${x.c.name}: ${SLOT_LABEL[f.slot]} (${ok})`); }
            job.done++; draw();
          }
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
    } catch (e) {
      log("Stopped: " + e.message, true);
      job.failed.push("Stopped: " + e.message);
    }
    window.removeEventListener("beforeunload", guard);
    try { if (wake) await wake.release(); } catch { /* fine */ }
    job.state = "done";
    try { await V.load(true); } catch { /* fine */ }
    log(job.stop ? "Stopped. Run it again to carry on." : "Finished.");
    draw();
  }
  const list = () => job.list;

  async function retry(fn, what) {
    const waits = [3000, 10000, 30000];
    for (let i = 0; ; i++) {
      try { return await fn(); }
      catch (e) {
        if (/sign in again/i.test(e.message)) throw e; // session gone: stop everything
        if (i >= waits.length) { job.failed.push(`${what}: ${e.message}`); log(`${what}: ${e.message}`, true); return null; }
        log(`${what}: ${e.message}, retrying in ${waits[i] / 1000}s`, true);
        await sleep(waits[i]);
      }
    }
  }

  async function uploadSheet(c, h, f, l) {
    const path = f.path.split("/").map(encodeURIComponent).join("/");
    const url = `https://raw.githubusercontent.com/Catgenova/ahsummoners/${l.commit}/${path}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${f.path}`);
    const name = f.path.split("/").pop();
    const file = new File([await res.blob()], name, { type: "image/png" });
    const img = await Sprite.decode(file);
    const columns = f.frames || Sprite.guessGrid(img).columns;
    const sheet = Sprite.normalise(img, columns, 1);
    const png = !sheet.repack && img.isPNG && img.exact ? new Blob([img.bytes], { type: "image/png" }) : Sprite.encodePNG(sheet);
    const preview = await Sprite.animatedWebP(Sprite.frames(sheet), f.fps || 8);
    const meta = {
      frameWidth: sheet.frameWidth, frameHeight: sheet.frameHeight, columns: sheet.columns, rows: 1, frameCount: sheet.frameCount,
      fps: Math.max(1, Math.round(f.fps || 8)), loop: !!f.loop,
      source: { file: "ahsummoners/" + f.path, width: img.width, height: img.height, repacked: sheet.repack },
    };
    const fd = new FormData();
    fd.append("sheet", png, f.slot + ".png");
    fd.append("meta", JSON.stringify(meta));
    if (preview) fd.append("preview", preview, f.slot + ".webp");
    await V.api(`/api/assets/${c.id}/${f.slot}`, { method: "POST", body: fd });
    return `${sheet.frameCount} frames${sheet.repack ? ", repacked" : ""}`;
  }

  window.Importer = { mount };
})();
