// A small in-memory stand-in for the Google APIs the Worker uses (OAuth
// tokens, signing keys, Drive v3, Sheets v4), enough to run the vault end to
// end without a Google account. Not a faithful copy of Google: just the calls
// and query shapes worker.js makes.
import { generateKeyPairSync, createSign, randomUUID } from "node:crypto";

export function createMockGoogle({ clientId }) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "test-key";
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
  const files = new Map(); // id -> { id, name, mimeType, parents, appProperties, trashed, modifiedTime, data: Buffer }
  const sheets = new Map(); // spreadsheetId -> { tabs: Map(title -> rows[][]), props: [{sheetId,title}] }
  const log = [];
  let clock = Date.now();

  const b64url = (buf) => Buffer.from(buf).toString("base64url");
  function idToken(claims) {
    const header = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
    const body = b64url(JSON.stringify({
      iss: "https://accounts.google.com", aud: clientId, iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600, email_verified: true, ...claims,
    }));
    const sig = createSign("RSA-SHA256").update(header + "." + body).sign(privateKey);
    return header + "." + body + "." + b64url(sig);
  }

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const stamp = () => new Date((clock += 1000)).toISOString();
  const pub = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, appProperties: f.appProperties || {}, modifiedTime: f.modifiedTime, size: String(f.data ? f.data.length : 0) });

  function newFile(meta, data) {
    const f = { id: "f" + randomUUID().replace(/-/g, "").slice(0, 20), name: meta.name, mimeType: meta.mimeType, parents: meta.parents || ["root"],
      appProperties: meta.appProperties || {}, trashed: false, modifiedTime: stamp(), data: data || Buffer.alloc(0) };
    files.set(f.id, f);
    if (f.mimeType === "application/vnd.google-apps.spreadsheet") {
      sheets.set(f.id, { tabs: new Map([["Sheet1", []]]), props: [{ sheetId: 0, title: "Sheet1" }] });
    }
    return f;
  }

  function matches(f, q) {
    for (const m of q.matchAll(/appProperties has \{ key='([^']+)' and value='([^']*)' \}/g)) {
      if ((f.appProperties || {})[m[1]] !== m[2]) return false;
    }
    for (const m of q.matchAll(/'([^']+)' in parents/g)) if (!f.parents.includes(m[1])) return false;
    if (/trashed=false/.test(q) && f.trashed) return false;
    return true;
  }

  function parseMultipart(contentType, buf) {
    const boundary = contentType.match(/boundary=([^;]+)/)[1];
    const parts = [];
    const sep = Buffer.from("--" + boundary);
    let pos = buf.indexOf(sep);
    while (pos >= 0) {
      const next = buf.indexOf(sep, pos + sep.length);
      if (next < 0) break;
      const chunk = buf.subarray(pos + sep.length + 2, next - 2); // skip \r\n ... \r\n
      const split = chunk.indexOf("\r\n\r\n");
      parts.push({ headers: chunk.subarray(0, split).toString(), body: chunk.subarray(split + 4) });
      pos = next;
    }
    return parts;
  }

  // "Tab!A2:M", "Tab!A1", "Tab!A5:K9", "Tab!A:M"
  function parseRange(r) {
    const [tab, a1] = decodeURIComponent(r).split("!");
    const m = a1.match(/^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/);
    const col = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return { tab: tab.replace(/^'(.*)'$/, "$1"), c0: col(m[1]), r0: m[2] ? +m[2] - 1 : 0, c1: m[3] ? col(m[3]) : col(m[1]), r1: m[4] ? +m[4] - 1 : Infinity };
  }

  function tabOf(sid, title) {
    const s = sheets.get(sid);
    if (!s || !s.tabs.has(title)) throw new Error("no tab " + title);
    return s.tabs.get(title);
  }

  function read(sid, range) {
    const { tab, c0, r0, c1, r1 } = parseRange(range);
    const rows = tabOf(sid, tab);
    const out = [];
    for (let r = r0; r < rows.length && r <= r1; r++) {
      const row = (rows[r] || []).slice(c0, c1 + 1);
      while (row.length && (row[row.length - 1] === "" || row[row.length - 1] === undefined)) row.pop();
      out.push(row);
    }
    while (out.length && !out[out.length - 1].length) out.pop();
    return out;
  }

  function write(sid, range, values) {
    const { tab, c0, r0 } = parseRange(range);
    const rows = tabOf(sid, tab);
    values.forEach((vals, i) => {
      const row = rows[r0 + i] || (rows[r0 + i] = []);
      vals.forEach((v, j) => { row[c0 + j] = v; });
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  }

  function clear(sid, range) {
    const { tab, c0, r0, c1, r1 } = parseRange(range);
    const rows = tabOf(sid, tab);
    for (let r = r0; r < rows.length && r <= r1; r++) for (let c = c0; c <= c1; c++) if (rows[r]) rows[r][c] = "";
  }

  async function handle(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    log.push(req.method + " " + url.host + path);

    if (url.host === "oauth2.googleapis.com" && path === "/token") {
      const p = new URLSearchParams(await req.text());
      if (p.get("client_id") !== clientId) return json({ error: "invalid_client" }, 401);
      if (p.get("grant_type") === "refresh_token") {
        return p.get("refresh_token") === "refresh-1" ? json({ access_token: "access-" + randomUUID(), expires_in: 3599 }) : json({ error: "invalid_grant" }, 400);
      }
      if (p.get("grant_type") === "authorization_code") {
        return json({ access_token: "access-0", expires_in: 3599, refresh_token: "refresh-1", scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive.file",
          id_token: idToken({ email: p.get("code") }) });
      }
    }
    if (url.host === "www.googleapis.com" && path === "/oauth2/v3/certs") return json({ keys: [jwk] });

    if (!/^Bearer access-/.test(req.headers.get("Authorization") || "")) return json({ error: { message: "unauthenticated" } }, 401);

    // ---- Drive
    if (url.host === "www.googleapis.com" && path === "/drive/v3/files" && req.method === "GET") {
      const q = url.searchParams.get("q") || "";
      return json({ files: [...files.values()].filter((f) => matches(f, q)).map(pub) });
    }
    if (url.host === "www.googleapis.com" && path === "/drive/v3/files" && req.method === "POST") {
      return json(pub(newFile(await req.json())));
    }
    let m = path.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (m && url.host === "www.googleapis.com") {
      const f = files.get(m[1]);
      if (!f) return json({ error: { message: "File not found" } }, 404);
      if (req.method === "GET" && url.searchParams.get("alt") === "media") {
        return new Response(f.data, { headers: { "Content-Type": f.mimeType } });
      }
      if (req.method === "PATCH") {
        const meta = await req.json();
        Object.assign(f, meta); f.modifiedTime = stamp();
        return json(pub(f));
      }
    }
    m = path.match(/^\/upload\/drive\/v3\/files(?:\/([^/]+))?$/);
    if (m && url.host === "www.googleapis.com") {
      const buf = Buffer.from(await req.arrayBuffer());
      const [metaPart, dataPart] = parseMultipart(req.headers.get("Content-Type"), buf);
      const meta = JSON.parse(metaPart.body.toString());
      if (m[1]) {
        const f = files.get(m[1]);
        if (!f) return json({ error: { message: "File not found" } }, 404);
        f.versions = (f.versions || 0) + 1;
        Object.assign(f, { name: meta.name || f.name, mimeType: meta.mimeType || f.mimeType, appProperties: { ...f.appProperties, ...(meta.appProperties || {}) }, data: dataPart.body, modifiedTime: stamp() });
        return json(pub(f));
      }
      return json(pub(newFile(meta, dataPart.body)));
    }

    // ---- Sheets
    if (url.host === "sheets.googleapis.com") {
      m = path.match(/^\/v4\/spreadsheets\/([^/:]+)(.*)$/);
      const sid = m[1], rest = m[2];
      const s = sheets.get(sid);
      if (!s) return json({ error: { message: "Requested entity was not found." } }, 404);
      if (rest === "" && req.method === "GET") return json({ sheets: s.props.map((p) => ({ properties: p })) });
      if (rest === ":batchUpdate") {
        const { requests } = await req.json();
        const replies = [];
        for (const r of requests) {
          if (r.updateSheetProperties) {
            const p = s.props.find((x) => x.sheetId === r.updateSheetProperties.properties.sheetId);
            const title = r.updateSheetProperties.properties.title;
            if (title && title !== p.title) { s.tabs.set(title, s.tabs.get(p.title)); s.tabs.delete(p.title); p.title = title; }
          }
          if (r.deleteDimension && r.deleteDimension.range.dimension === "ROWS") {
            const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
            const p = s.props.find((x) => x.sheetId === sheetId);
            (s.tabs.get(p.title) || []).splice(startIndex, endIndex - startIndex);
          }
          if (r.deleteDimension && r.deleteDimension.range.dimension === "COLUMNS") {
            const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
            const p = s.props.find((x) => x.sheetId === sheetId);
            for (const row of s.tabs.get(p.title) || []) if (row) row.splice(startIndex, endIndex - startIndex);
          }
          if (r.addSheet) {
            const sheetId = r.addSheet.properties.sheetId ?? 200 + s.props.length;
            s.props.push({ sheetId, title: r.addSheet.properties.title }); s.tabs.set(r.addSheet.properties.title, []);
            replies.push({ addSheet: { properties: { sheetId, title: r.addSheet.properties.title } } });
          } else replies.push({});
        }
        return json({ replies });
      }
      if (rest === "/values:batchGet") {
        return json({ valueRanges: url.searchParams.getAll("ranges").map((r) => ({ range: r, values: read(sid, r) })) });
      }
      if (rest === "/values:batchUpdate") {
        const { data, valueInputOption } = await req.json();
        if (valueInputOption !== "RAW") throw new Error("expected RAW");
        for (const d of data) write(sid, d.range, d.values);
        return json({});
      }
      if (rest === "/values:batchClear") {
        for (const r of (await req.json()).ranges) clear(sid, r);
        return json({});
      }
      m = rest.match(/^\/values\/(.+):append$/);
      if (m) {
        // Google appends from the first column of the "table" it finds in the range, so
        // anything wider than column A can land rows shifted right (the Worker sends A:A).
        if (!/!A:A$/.test(decodeURIComponent(m[1]))) throw new Error("append range must be column A: " + decodeURIComponent(m[1]));
        const { tab } = parseRange(m[1]);
        const rows = tabOf(sid, tab);
        let last = rows.length; while (last > 0 && !(rows[last - 1] || []).some((v) => v !== "" && v !== undefined)) last--;
        const values = (await req.json()).values;
        write(sid, `${tab}!A${last + 1}`, values);
        return json({ updates: { updatedRange: `${tab}!A${last + 1}:Z${last + values.length}` } });
      }
    }
    return json({ error: { message: "mock: unhandled " + req.method + " " + req.url } }, 500);
  }

  function installFetch() {
    const real = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      const host = new URL(req.url).host;
      if (/(^|\.)googleapis\.com$/.test(host)) return handle(req);
      return real(input, init);
    };
  }

  return { idToken, files, sheets, log, installFetch, tab: (title) => [...sheets.values()][0].tabs.get(title) };
}

export function memoryKV() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, String(v)); }, delete: async (k) => { m.delete(k); }, _m: m };
}
