// Deploys worker.js to the `ahsvault` Cloudflare Worker: replaces the code only, so the
// Worker's bindings (KV), variables, secrets and settings stay as set in the dashboard.
// Then waits for the Worker's front page to show this file's BUILD.
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node deploy.mjs
// The token needs Account › Workers Scripts › Edit. Run by .github/workflows/ahsvault-worker.yml.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = "ahsvault";
const FRONT = "https://ahsvault.perecatgenova.workers.dev/";
const token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) { console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set (repo secrets)."); process.exit(1); }

const code = fs.readFileSync(path.join(here, "worker.js"), "utf8");
const build = (/const BUILD = "([^"]+)"/.exec(code) || [])[1];
if (!build) { console.error("worker.js has no BUILD line."); process.exit(1); }

const form = new FormData();
form.append("metadata", new Blob([JSON.stringify({ main_module: "worker.js" })], { type: "application/json" }));
form.append("worker.js", new Blob([code], { type: "application/javascript+module" }), "worker.js");
const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${SCRIPT}/content`, {
  method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: form,
});
const out = await res.json().catch(() => ({}));
if (!res.ok || !out.success) {
  console.error(`Cloudflare refused the upload (HTTP ${res.status}):`, JSON.stringify(out.errors || out));
  process.exit(1);
}
console.log(`Uploaded worker.js (build "${build}").`);

// The new code can take a few seconds to reach every edge.
for (let i = 0; i < 20; i++) {
  const page = await fetch(FRONT, { cache: "no-store" }).then((r) => r.text()).catch(() => "");
  if (page.includes(`build ${build}`)) { console.log(`Live: ${FRONT} shows build "${build}".`); process.exit(0); }
  await new Promise((ok) => setTimeout(ok, 3000));
}
console.error(`Uploaded, but ${FRONT} doesn't show build "${build}" after a minute.`);
process.exit(1);
