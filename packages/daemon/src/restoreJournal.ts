import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { atomicPrivateWrite } from "./atomic.js";

const FILES = new Set(["settings.json", "macros.json", "hooks.json", "chains.json", "tasks.json", "time.json"]);
const allowed = (rel: string) => FILES.has(rel) || /^layouts\/[a-zA-Z0-9_-]+\.json$/.test(rel);
const name = (home: string) => path.join(home, ".restore-pending.json");
const hash = (buf: Buffer) => crypto.createHash("sha256").update(buf).digest("hex");
const MAX = 64 * 1024 * 1024;
type Entry = { rel: string; original: string | null; sha256: string | null };
async function readOriginal(file: string): Promise<Buffer | null> {
  const st = await fs.lstat(file).catch(e => { if (e.code === "ENOENT") return null; throw e; });
  if (!st) return null;
  if (!st.isFile() || st.size > 8 * 1024 * 1024) throw new Error("Destino de restauración inválido");
  return fs.readFile(file);
}
async function syncDir(home: string) {
  if (process.platform === "win32") return;
  try { const h = await fs.open(home, "r"); try { await h.sync(); } finally { await h.close(); } } catch {}
}
async function finalize(home: string) {
  // Rename is the commit point. A crash after rename must never trigger rollback.
  const committed = path.join(home, ".restore-completed-" + crypto.randomUUID());
  await fs.rename(name(home), committed);
  await syncDir(home);
  await fs.rm(committed, { force: true }).catch(() => {});
}
export async function recoverRestore(home: string): Promise<boolean> {
  const file = name(home);
  const st = await fs.lstat(file).catch(e => { if (e.code === "ENOENT") return null; throw e; });
  if (!st) return false;
  if (!st.isFile() || st.size > 100 * 1024 * 1024) throw new Error("Journal de restauración inválido");
  const j = JSON.parse(await fs.readFile(file, "utf8"));
  if (j.version !== 1 || !Array.isArray(j.entries) || j.entries.length > 10000) throw new Error("Journal de restauración inválido");
  const seen = new Set<string>();
  let size = 0;
  const originals: [string, Buffer | null][] = [];
  for (const e of j.entries as Entry[]) {
    if (!e || typeof e.rel !== "string" || !allowed(e.rel) || seen.has(e.rel)) throw new Error("Journal de restauración inválido");
    seen.add(e.rel);
    if (e.original === null && e.sha256 === null) { originals.push([e.rel, null]); continue; }
    if (typeof e.original !== "string" || typeof e.sha256 !== "string") throw new Error("Journal de restauración inválido");
    const buf = Buffer.from(e.original, "base64");
    size += buf.length;
    if (size > MAX || buf.length > 8 * 1024 * 1024 || hash(buf) !== e.sha256) throw new Error("Integridad de journal inválida");
    originals.push([e.rel, buf]);
  }
  // Validate every original before touching any target. Repeat is safe after a second crash.
  for (const [rel, buf] of originals) {
    const target = path.join(home, rel);
    if (buf === null) { await fs.rm(target, { force: true }); await syncDir(path.dirname(target)); }
    else await atomicPrivateWrite(target, buf);
  }
  await finalize(home);
  return true;
}
export async function restoreTransaction(home: string, files: Map<string, Buffer>, afterWrite?: (count: number) => Promise<void>) {
  if (await fs.lstat(name(home)).then(() => true, e => { if (e.code === "ENOENT") return false; throw e; })) throw new Error("Recuperación pendiente");
  const entries: Entry[] = [];
  let size = 0;
  for (const rel of files.keys()) {
    if (!allowed(rel)) throw new Error("Ruta de restauración inválida");
    const original = await readOriginal(path.join(home, rel));
    size += original?.length ?? 0;
    if (size > MAX) throw new Error("Originales excesivos");
    entries.push({ rel, original: original?.toString("base64") ?? null, sha256: original ? hash(original) : null });
  }
  await atomicPrivateWrite(name(home), JSON.stringify({ version: 1, entries }));
  try {
    let count = 0;
    for (const [rel, buf] of files) { await atomicPrivateWrite(path.join(home, rel), buf); await afterWrite?.(++count); }
    await finalize(home);
  } catch (e) {
    try { await recoverRestore(home); } catch { throw new Error("Recuperación pendiente; reinicia tras liberar espacio. Journal preservado."); }
    throw e;
  }
}
