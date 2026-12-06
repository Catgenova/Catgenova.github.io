// Spritesheet tools for AH Vault, all in the browser:
//   decode      file -> exact RGBA pixels (PNG via UPNG, so soft edges keep
//               their exact colour; other formats through a canvas)
//   guessGrid   how many frames sit side by side
//   normalise   repack into equal cells when the width doesn't divide evenly,
//               so Unity can slice the sheet on a grid
//   encodePNG   lossless PNG of the result
//   animatedWebP looping preview built from the frames
(function () {
  "use strict";

  async function decode(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const isPNG = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if (isPNG && window.UPNG) {
      const img = UPNG.decode(buf);
      const rgba = new Uint8Array(UPNG.toRGBA8(img)[0]);
      return { width: img.width, height: img.height, rgba, exact: true, isPNG: true, bytes: buf, name: file.name };
    }
    const bmp = await createImageBitmap(new Blob([buf], { type: file.type || "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const rgba = new Uint8Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
    return { width: c.width, height: c.height, rgba, exact: false, isPNG, bytes: buf, name: file.name };
  }

  // Columns that are fully transparent from top to bottom.
  function emptyColumns(img) {
    const { width: w, height: h, rgba } = img;
    const empty = new Uint8Array(w).fill(1);
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < w; x++) if (empty[x] && rgba[row + x * 4 + 3] > 8) empty[x] = 0;
    }
    return empty;
  }

  function contentRuns(empty) {
    const runs = [];
    let start = -1;
    for (let x = 0; x <= empty.length; x++) {
      const filled = x < empty.length && !empty[x];
      if (filled && start < 0) start = x;
      if (!filled && start >= 0) { runs.push([start, x - 1]); start = -1; }
    }
    return runs;
  }

  // A single-row sheet: try every frame count whose cell borders all land on
  // empty columns, and prefer square cells, then the count of separate shapes.
  function guessGrid(img) {
    const empty = emptyColumns(img);
    const runs = contentRuns(empty);
    const w = img.width, h = img.height;
    const fits = (n) => {
      for (let i = 1; i < n; i++) {
        const x = Math.round((i * w) / n);
        if (!empty[Math.min(w - 1, x)] && !empty[Math.max(0, x - 1)]) return false;
      }
      return true;
    };
    const valid = [];
    for (let n = 1; n <= Math.min(128, w); n++) if (fits(n)) valid.push(n);
    const square = Math.round(w / h);
    let best = valid.includes(square) && square > 1 ? square : 0;
    if (!best) {
      best = valid.slice().sort((a, b) => Math.abs(a - runs.length) - Math.abs(b - runs.length) || a - b)[0] || 1;
    }
    return { columns: best, rows: 1, shapes: runs.length };
  }

  function layout(img, columns, rows) {
    const frameWidth = Math.ceil(img.width / columns);
    const frameHeight = Math.ceil(img.height / rows);
    const repack = img.width % columns !== 0 || img.height % rows !== 0;
    return { columns, rows, frameWidth, frameHeight, frameCount: columns * rows, repack };
  }

  // Copy each frame into an equal-size cell. A frame's pixels keep their place
  // inside the cell (to within half a pixel), so the animation doesn't wobble.
  function normalise(img, columns, rows) {
    const L = layout(img, columns, rows);
    if (!L.repack) return { ...L, width: img.width, height: img.height, rgba: img.rgba };
    const W = L.frameWidth * columns, H = L.frameHeight * rows;
    const out = new Uint8Array(W * H * 4);
    for (let r = 0; r < rows; r++) {
      const y0 = Math.round((r * img.height) / rows), y1 = Math.round(((r + 1) * img.height) / rows);
      for (let c = 0; c < columns; c++) {
        const x0 = Math.round((c * img.width) / columns), x1 = Math.round(((c + 1) * img.width) / columns);
        for (let y = y0; y < y1; y++) {
          const src = (y * img.width + x0) * 4;
          const dst = ((r * L.frameHeight + (y - y0)) * W + c * L.frameWidth) * 4;
          out.set(img.rgba.subarray(src, src + (x1 - x0) * 4), dst);
        }
      }
    }
    return { ...L, width: W, height: H, rgba: out };
  }

  // Flip every frame left-to-right inside its own cell, for art drawn facing
  // left. Frames stay in their cells and in order (mirroring the whole sheet
  // would also play the animation backwards). The sheet must already be in
  // equal cells, as every saved sheet is.
  function mirror(img, meta) {
    const fw = meta.frameWidth, fh = meta.frameHeight, columns = meta.columns, rows = meta.rows;
    if (img.width !== fw * columns || img.height !== fh * rows) {
      throw new Error(`the sheet is ${img.width}×${img.height}, not ${columns}×${rows} cells of ${fw}×${fh}`);
    }
    const W = img.width, src = img.rgba, out = new Uint8Array(src.length);
    for (let y = 0; y < img.height; y++) {
      const row = y * W * 4;
      for (let c = 0; c < columns; c++) {
        const x0 = c * fw;
        for (let x = 0; x < fw; x++) {
          const from = row + (x0 + x) * 4, to = row + (x0 + fw - 1 - x) * 4;
          out[to] = src[from]; out[to + 1] = src[from + 1]; out[to + 2] = src[from + 2]; out[to + 3] = src[from + 3];
        }
      }
    }
    return { columns, rows, frameWidth: fw, frameHeight: fh, frameCount: meta.frames || columns * rows, repack: false, width: W, height: img.height, rgba: out };
  }

  function encodePNG(sheet) {
    const ab = UPNG.encode([sheet.rgba.buffer.slice(sheet.rgba.byteOffset, sheet.rgba.byteOffset + sheet.rgba.byteLength)], sheet.width, sheet.height, 0);
    return new Blob([ab], { type: "image/png" });
  }

  // One canvas per frame, in reading order.
  function frames(sheet) {
    const list = [];
    for (let r = 0; r < sheet.rows; r++) {
      for (let c = 0; c < sheet.columns; c++) {
        const cv = document.createElement("canvas");
        cv.width = sheet.frameWidth; cv.height = sheet.frameHeight;
        const data = new ImageData(sheet.frameWidth, sheet.frameHeight);
        for (let y = 0; y < sheet.frameHeight; y++) {
          const src = ((r * sheet.frameHeight + y) * sheet.width + c * sheet.frameWidth) * 4;
          data.data.set(sheet.rgba.subarray(src, src + sheet.frameWidth * 4), y * sheet.frameWidth * 4);
        }
        cv.getContext("2d").putImageData(data, 0, 0);
        list.push(cv);
      }
    }
    return list;
  }

  const toBlob = (canvas, type, q) => new Promise((res) => canvas.toBlob(res, type, q));

  // Can this browser write WebP? (Safari can't; the site then animates the
  // PNG itself and saves no preview.)
  let webpOK = null;
  async function canEncodeWebP() {
    if (webpOK === null) {
      const c = document.createElement("canvas"); c.width = c.height = 2;
      const b = await toBlob(c, "image/webp", 1);
      webpOK = !!b && b.type === "image/webp";
    }
    return webpOK;
  }

  // Split a still WebP file into its chunks.
  function chunks(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    if (tag(0) !== "RIFF" || tag(8) !== "WEBP") throw new Error("not a WebP");
    const out = [];
    for (let o = 12; o + 8 <= bytes.length;) {
      const size = dv.getUint32(o + 4, true);
      out.push({ tag: tag(o), raw: bytes.subarray(o, o + 8 + size + (size & 1)) });
      o += 8 + size + (size & 1);
    }
    return out;
  }

  const u24 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
  const u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

  // Stitch still WebP frames into one looping animated WebP.
  async function animatedWebP(frameCanvases, fps) {
    if (!(await canEncodeWebP())) return null;
    const W = frameCanvases[0].width, H = frameCanvases[0].height;
    const duration = Math.max(10, Math.round(1000 / fps));
    const parts = [];
    for (const cv of frameCanvases) {
      const blob = await toBlob(cv, "image/webp", 1);
      const cs = chunks(new Uint8Array(await blob.arrayBuffer())).filter((c) => c.tag === "ALPH" || c.tag === "VP8 " || c.tag === "VP8L");
      const data = cs.reduce((n, c) => n + c.raw.length, 0);
      const header = new Uint8Array([
        ...ascii("ANMF"), ...u32(16 + data),
        ...u24(0), ...u24(0), ...u24(cv.width - 1), ...u24(cv.height - 1), ...u24(duration),
        0b00000011, // don't blend with the previous frame; clear it afterwards
      ]);
      parts.push(header, ...cs.map((c) => c.raw));
    }
    const vp8x = new Uint8Array([...ascii("VP8X"), ...u32(10), 0b00010010, 0, 0, 0, ...u24(W - 1), ...u24(H - 1)]);
    const anim = new Uint8Array([...ascii("ANIM"), ...u32(6), 0, 0, 0, 0, 0, 0]); // transparent, loop forever
    const body = [vp8x, anim, ...parts];
    const size = 4 + body.reduce((n, p) => n + p.length, 0);
    return new Blob([new Uint8Array([...ascii("RIFF"), ...u32(size), ...ascii("WEBP")]), ...body], { type: "image/webp" });
  }

  // Draws a sheet's frames onto a canvas in a loop. Returns a stop function.
  function play(canvas, image, meta) {
    const ctx = canvas.getContext("2d");
    canvas.width = meta.frameWidth; canvas.height = meta.frameHeight;
    let i = 0, last = 0, raf = 0, stopped = false;
    const step = (t) => {
      if (stopped) return;
      if (!canvas.isConnected && last) { stopped = true; return; }
      if (t - last >= 1000 / meta.fps) {
        last = t;
        const c = i % meta.columns, r = Math.floor(i / meta.columns);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, c * meta.frameWidth, r * meta.frameHeight, meta.frameWidth, meta.frameHeight, 0, 0, meta.frameWidth, meta.frameHeight);
        i = (i + 1) % meta.frames;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { stopped = true; cancelAnimationFrame(raf); };
  }

  // What's painted in a sheet of equal cells, for the upload checks: the frames with nothing
  // in them, the painted area across all frames (in cell coordinates), and how many frames'
  // paint touches each cell edge (art cut off by its cell, or a wrong grid).
  function inspect(sheet) {
    const { width: W, rgba, frameWidth: fw, frameHeight: fh, columns, frameCount } = sheet;
    const A = 16, empty = [];
    let x0 = fw, y0 = fh, x1 = -1, y1 = -1;
    const touch = { left: 0, right: 0, top: 0, bottom: 0 };
    for (let f = 0; f < frameCount; f++) {
      const cx = (f % columns) * fw, cy = Math.floor(f / columns) * fh;
      let any = false, l = false, r = false, t = false, b = false;
      for (let y = 0; y < fh; y++) {
        const row = ((cy + y) * W + cx) * 4;
        for (let x = 0; x < fw; x++) {
          if (rgba[row + x * 4 + 3] < A) continue;
          any = true;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          if (x === 0) l = true; if (x === fw - 1) r = true; if (y === 0) t = true; if (y === fh - 1) b = true;
        }
      }
      if (!any) empty.push(f + 1);
      touch.left += l; touch.right += r; touch.top += t; touch.bottom += b;
    }
    const painted = x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    return { empty, painted, touch, frames: frameCount };
  }

  window.Sprite = { decode, guessGrid, layout, normalise, mirror, encodePNG, frames, canEncodeWebP, animatedWebP, play, inspect };
})();
