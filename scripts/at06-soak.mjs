// Isolated Linux daemon: sustained malformed and oversized requests with RSS sampling.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const seconds = Number(process.env.AT06_SOAK_SECONDS ?? 60);
assert(Number.isInteger(seconds) && seconds >= 10 && seconds <= 300);
const home = await fs.mkdtemp(path.join(os.tmpdir(), "celyn-at06-"));
const port = 7898;
const base = "http://127.0.0.1:" + port;
const daemon = spawn(process.execPath, ["--import", "tsx", "packages/daemon/src/index.ts"], {
  stdio: "ignore", env: { ...process.env, KERN_HOME: home, KERN_HOST: "127.0.0.1", KERN_PORT: String(port), KERN_TOKEN: "", KERN_VAULT_KEY: randomBytes(32).toString("base64"), KERN_MAX_BODY_BYTES: "4096", KERN_HTTP_RATE: "300" },
});
const exited = once(daemon, "exit");
const rss = async () => Number((await fs.readFile("/proc/" + daemon.pid + "/status", "utf8")).match(/^VmRSS:\s+(\d+)/m)?.[1] ?? NaN);
const health = async () => (await fetch(base + "/api/info", { signal: AbortSignal.timeout(2000) })).ok;
let count = 0;
const body = JSON.stringify({ text: "x".repeat(8192) });
const batch = async () => {
  await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const r = await fetch(base + "/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: i % 2 ? body : "{", signal: AbortSignal.timeout(5000) });
    await r.text();
    assert([400, 413, 429].includes(r.status), "unexpected status " + r.status);
    count++;
  }));
  await new Promise(r => setTimeout(r, 40));
};
try {
  let ready = false;
  for (let i = 0; i < 80; i++) { try { if (await health()) { ready = true; break; } } catch {} await new Promise(r => setTimeout(r, 250)); }
  assert(ready, "daemon did not start");
  for (let i = 0; i < 20; i++) await batch();
  const baseline = await rss();
  assert(Number.isFinite(baseline));
  let peak = baseline, samples = 0;
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    await batch();
    if (++samples % 10 === 0) { peak = Math.max(peak, await rss()); assert(await health()); }
  }
  const final = await rss();
  assert(await health());
  assert(Number.isFinite(final) && Number.isFinite(peak));
  const result = { seconds, rejected: count, baselineKiB: baseline, peakKiB: peak, finalKiB: final, growthKiB: peak - baseline };
  console.log("AT-06 SOAK " + JSON.stringify(result));
  assert(count >= seconds * 10, "insufficient load");
  assert(peak - baseline < 128 * 1024, "RSS growth exceeds 128 MiB");
} finally {
  daemon.kill(); await exited;
  await fs.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
