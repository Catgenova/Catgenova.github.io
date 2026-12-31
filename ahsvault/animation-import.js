// AHS1, a little-endian uint32 JSON length, the UTF-8 sheet index, then each PNG in order.
// File slices keep the browser from loading the entire pack into memory.
(() => {
  const key = r => r.id + "/" + r.slot;
  const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    b => b.toString(16).padStart(2, "0")).join("");
  const slots = /^(idle[1-4]?|death|skill[123]|portrait_(idle[1-4]?|talk|mad|react|laugh)|fx_(s[123]_(back|front|reach|throw|hit|ally)|(surface|submerge|return|sink|poison)_front))$/;
  const fields = ["frameWidth", "frameHeight", "columns", "rows", "frameCount", "fps"];
  async function read(file, roster) {
    const head = new DataView(await file.slice(0, 8).arrayBuffer());
    if (head.getUint32(0) !== 0x41485331 || head.getUint32(4, true) > 8000000) throw Error("Invalid AHS1 header");
    let offset = 8 + head.getUint32(4, true);
    const rows = JSON.parse(await file.slice(8, offset).text()), seen = new Set();
    if (!Array.isArray(rows) || !rows.length) throw Error("Empty index");
    for (const r of rows) {
      const m = r.meta, name = key(r);
      if (!roster.has(r.id) || !/^(c|m-)\d+$/.test(r.id) || !slots.test(r.slot) ||
          (r.id.startsWith("c") && /idle[34]$|portrait_idle[12]$/.test(r.slot)) ||
          seen.has(name) || !Number.isSafeInteger(r.bytes) || r.bytes < 24 || r.bytes > 60000000 ||
          !/^[a-f0-9]{64}$/.test(r.sha256) || !fields.every(k => Number.isInteger(m[k]) && m[k] > 0) ||
          m.frameCount > m.columns * m.rows || m.frameCount > 4096 || m.fps > 120 || typeof m.loop !== "boolean" ||
          m.frameWidth * m.columns !== m.source.width || m.frameHeight * m.rows !== m.source.height ||
          !Number.isInteger(m.releaseFrame) || m.releaseFrame < -1 || m.releaseFrame >= m.frameCount ||
          (r.slot.startsWith("fx_") && !(m.perFrame > 0 && ["pivotX","pivotY","start","perFrame","span","near","far","dash"].every(k => Number.isInteger(m[k])))))
        throw Error("Invalid or duplicate sheet " + name);
      seen.add(name);
      r.png = file.slice(offset, offset += r.bytes, "image/png");
      r.receipt = "vault-upload-v1/" + name;
      r.signature = r.sha256 + JSON.stringify(m);
    }
    if (file.size !== offset) throw Error("Pack length does not match its index");
    return rows;
  }

  async function form(r) {
    const bytes = await r.png.arrayBuffer(), header = new DataView(bytes), m = r.meta;
    if (header.getUint32(0) !== 0x89504e47 || header.getUint32(16) !== m.source.width ||
        header.getUint32(20) !== m.source.height || await digest(bytes) !== r.sha256) throw Error("PNG check failed for " + key(r));
    const bitmap = await createImageBitmap(r.png), frames = [];
    const ratio = Math.min(1, 192 / Math.max(m.frameWidth, m.frameHeight));
    try {
      for (let i = 0; i < m.frameCount; i++) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(m.frameWidth * ratio));
        c.height = Math.max(1, Math.round(m.frameHeight * ratio));
        c.getContext("2d").drawImage(bitmap, i % m.columns * m.frameWidth, Math.floor(i / m.columns) * m.frameHeight,
          m.frameWidth, m.frameHeight, 0, 0, c.width, c.height);
        frames.push(c);
      }
    } finally { bitmap.close(); }
    const preview = await Sprite.animatedWebP(frames, m.fps);
    if (!preview) throw Error("WebP preview unavailable");
    const data = new FormData();
    data.append("sheet", r.png, r.slot + ".png");
    data.append("meta", JSON.stringify(m));
    data.append("preview", preview, r.slot + ".webp");
    return data;
  }

  function mount(app, state, api, load) {
    app.innerHTML = '<div class="pad"><h1>Animation import</h1><p>Select an approved .ahbatch file. Only listed sheets are replaced. Drive keeps earlier versions.</p>' +
      '<input type="file" accept=".ahbatch" aria-label="Animation pack"><p id="summary"></p>' +
      '<button disabled id="sample">Upload first three</button> <button disabled id="run">Upload remaining</button> <button disabled id="pause">Pause</button>' +
      '<p role="status"></p><progress style="width:100%"></progress><pre style="white-space:pre-wrap"></pre><details><summary>Review sheets</summary><pre id="list"></pre></details></div>';
    const $ = s => app.querySelector(s), input = $("input"), sample = $("#sample"), run = $("#run"), pause = $("#pause"),
      status = $("[role=status]"), bar = $("progress"), log = $("pre"), summary = $("#summary"), list = $("#list");
    const roster = new Map([...state.characters, ...(state.mc || [])].map(c => [c.id, c.name || c.id]));
    let rows = [], paused = false, failed = [], active = new Set();
    const pending = () => rows.filter(r => !r.done);
    function progress(message) {
      bar.max = rows.length || 1;
      bar.value = rows.length - pending().length;
      status.textContent = message + " · " + bar.value + " / " + rows.length + " saved · " + failed.length + " failed";
      log.textContent = [...active, ...failed.slice(-8)].join("\n");
    }
    function controls(busy) {
      input.disabled = busy;
      run.disabled = sample.disabled = busy || !pending().length;
      pause.disabled = !busy;
    }
    input.onchange = async () => {
      rows = []; failed = []; list.textContent = summary.textContent = "";
      controls(false);
      if (!input.files.length) return;
      input.disabled = true;
      try {
        const pack = await read(input.files[0], roster);
        const current = new Map(state.assets.filter(a => a.kind === "sheet").map(a => [a.char + "/" + a.slot, a]));
        let replacements = 0;
        for (const r of pack) {
          const old = current.get(key(r));
          r.done = !!old && localStorage.getItem(r.receipt) === JSON.stringify([r.signature, old.id, old.modifiedTime]);
          if (old && !r.done) replacements++;
        }
        rows = pack;
        summary.textContent = new Set(rows.map(r => r.id)).size + " characters · " + replacements + " replacements · " +
          (pending().length - replacements) + " new sheets. Keep this tab open while uploading.";
        list.textContent = rows.map(r => key(r) + "  " + r.meta.frameCount + " frames at " + r.meta.fps + " fps").join("\n");
        progress("Ready");
      } catch (e) { rows = []; progress(e.message); }
      controls(false);
    };
    pause.onclick = () => { paused = true; progress("Finishing current sheets"); };
    async function send(r) {
      const data = await form(r);
      data.append("name", roster.get(r.id));
      for (let attempt = 0; ; attempt++) {
        try {
          const { files } = await api("/api/assets/" + key(r), { method: "POST", body: data });
          const sheet = files?.find(f => f.appProperties?.kind === "sheet");
          if (!sheet || files.length !== 3 || +sheet.size !== r.bytes || +sheet.appProperties.frames !== r.meta.frameCount ||
              +sheet.appProperties.fps !== r.meta.fps) throw Error("Incomplete Drive receipt");
          localStorage.setItem(r.receipt, JSON.stringify([r.signature, sheet.id, sheet.modifiedTime]));
          r.done = true;
          return;
        } catch (e) {
          if (attempt >= 3 || paused || !/network|fetch|quota|rate limit|429|5\d\d|timeout/i.test(e.message)) throw e;
          await new Promise(resolve => setTimeout(resolve, 5000 * (2 ** attempt)));
        }
      }
    }
    async function start(limit) {
      const queue = pending().slice(0, limit);
      if (input.disabled || !queue.length) return;
      paused = false; failed = []; controls(true);
      const busy = new Set();
      async function lane() {
        while (!paused && status.isConnected) {
          const index = queue.findIndex(r => !busy.has(r.id));
          if (index < 0) return;
          const [r] = queue.splice(index, 1);
          busy.add(r.id); active.add(key(r)); progress("Uploading");
          try { await send(r); }
          catch (e) {
            failed.push(key(r) + "  " + e.message);
            if (failed.length >= 4 || /sign in/i.test(e.message)) paused = true;
          } finally { active.delete(key(r)); busy.delete(r.id); progress(paused ? "Pausing" : "Uploading"); }
        }
      }
      const warn = e => { e.preventDefault(); e.returnValue = ""; };
      window.addEventListener("beforeunload", warn);
      try {
        await Promise.all(Array.from({length: 5}, lane));
        state = await load(true);
        progress(pending().length ? "Paused" : "Complete");
      } catch (e) { progress(e.message); }
      finally { window.removeEventListener("beforeunload", warn); controls(false); }
    }
    sample.onclick = () => start(3);
    run.onclick = () => start(rows.length);
  }
  window.AnimationImport = { mount, read };
})();
