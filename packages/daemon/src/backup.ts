// Copia de seguridad automática de layouts y ajustes. Solo se copian archivos de configuración sin secretos:
// nunca secrets.json, master.key, historial de terminales ni la auditoría.
import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { atomicPrivateWrite } from "./atomic.js";
import { KERN_HOME, loadLayout, protectSqlLayout } from "./layouts.js";

const MANIFEST = "manifest.json";
const MAX_FILE = 8 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;
const FILES = ["settings.json", "macros.json", "hooks.json", "chains.json", "tasks.json", "time.json"];
const dirBackups = () => path.join(KERN_HOME, "backups");
export const stamp = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;

async function collect(): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const f of FILES) { try { out.set(f, await readBounded(path.join(KERN_HOME, f))); } catch (e: any) { if (e.code !== "ENOENT") throw e; } }
  const layouts = await fs.readdir(path.join(KERN_HOME, "layouts")).catch((e: any) => { if (e?.code === "ENOENT") return []; throw e; });
  for (const f of layouts) if (f.endsWith(".json")) {
    // An invalid legacy file is not safe to copy; leave it untouched. A locked valid layout aborts the backup.
    const raw = (await readBounded(path.join(KERN_HOME, "layouts", f))).toString("utf8");
    try { JSON.parse(raw); } catch { continue; }
    const layout = await loadLayout(f.slice(0, -5)); if (layout !== null) out.set("layouts/" + f, Buffer.from(JSON.stringify(layout, null, 2)));
  }
  return out;
}
const hash = (buf: Buffer) => crypto.createHash("sha256").update(buf).digest("hex");
const manifest = (m: Map<string, Buffer>) => ({ version: 1, files: [...m].sort(([a], [b]) => a.localeCompare(b)).map(([name, buf]) => ({ name, bytes: buf.length, sha256: hash(buf) })) });
const digest = (m: Map<string, Buffer>) => hash(Buffer.from(JSON.stringify(manifest(m))));
async function readBounded(file: string) {
  const st = await fs.lstat(file);
  if (!st.isFile() || st.size > MAX_FILE) throw new Error("Archivo de copia inválido o excesivo");
  return fs.readFile(file);
}
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> { const r = queue.then(fn, fn); queue = r.catch(() => {}); return r; }

export async function listBackups(): Promise<{ name: string; files: number }[]> {
  try {
    const names = (await fs.readdir(dirBackups())).filter((n) => /^\d{8}-\d{6}/.test(n)).sort().reverse();
    return Promise.all(names.map(async (name) => ({ name, files: (await collectFrom(path.join(dirBackups(), name)).catch(() => new Map())).size })));
  } catch { return []; }
}
async function collectFrom(dir: string, verify = false): Promise<Map<string, Buffer>> {
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error("Copia inválida");
  const out = new Map<string, Buffer>();
  const add = async (rel: string) => {
    const buf = await readBounded(path.join(dir, rel));
    out.set(rel, buf);
    if ([...out.values()].reduce((n, b) => n + b.length, 0) > MAX_TOTAL) throw new Error("Copia excesiva");
  };
  for (const f of FILES) { try { await add(f); } catch (e: any) { if (e.code !== "ENOENT") throw e; } }
  const layoutDir = path.join(dir, "layouts");
  const st = await fs.lstat(layoutDir).catch(e => { if (e.code === "ENOENT") return null; throw e; });
  if (st && !st.isDirectory()) throw new Error("Directorio de layouts inválido");
  if (st) for (const f of await fs.readdir(layoutDir)) {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(f)) throw new Error("Nombre de layout inválido");
    await add("layouts/" + f);
  }
  if (verify) {
    const raw = await readBounded(path.join(dir, MANIFEST)).catch(e => { if (e.code === "ENOENT") return null; throw e; });
    if (raw && JSON.stringify(JSON.parse(raw.toString())) !== JSON.stringify(manifest(out))) throw new Error("Integridad de copia inválida");
    if (!raw && /-v1(?:-|$)/.test(path.basename(dir))) throw new Error("Manifiesto de copia ausente");
    if (!raw) console.warn("Celyn: copia histórica sin manifiesto; verificación sintáctica únicamente");
    for (const buf of out.values()) JSON.parse(buf.toString("utf8"));
  }
  return out;
}

/** Hace una copia si algo cambió desde la última (o si force). Conserva solo las `keep` más recientes. */
async function makeBackupInternal(opts: { force?: boolean; keep?: number; now?: Date; label?: string } = {}): Promise<{ name: string | null; files: number }> {
  const files = await collect();
  if (!files.size) return { name: null, files: 0 };
  if ([...files.values()].reduce((n, b) => n + b.length, 0) > MAX_TOTAL) throw new Error("Copia excesiva");
  const last = (await listBackups())[0];
  if (!opts.force && last && digest(await collectFrom(path.join(dirBackups(), last.name), true).catch(() => new Map())) === digest(files)) return { name: null, files: files.size };
  let name = stamp(opts.now) + "-v1" + (opts.label ? `-${opts.label.replace(/[^a-z0-9]/gi, "").slice(0, 12)}` : "");
  for (let i = 2; await fs.stat(path.join(dirBackups(), name)).then(() => true, () => false); i++) name = `${stamp(opts.now)}-v1-${i}`;
  const base = path.join(dirBackups(), name);
  const stage = path.join(dirBackups(), ".stage-" + crypto.randomUUID());
  await fs.mkdir(stage, { recursive: true, mode: 0o700 });
  try {
    for (const [rel, buf] of files) await atomicPrivateWrite(path.join(stage, rel), buf);
    await atomicPrivateWrite(path.join(stage, MANIFEST), JSON.stringify(manifest(files)));
    await collectFrom(stage, true);
    await fs.rename(stage, base);
  } finally { await fs.rm(stage, { recursive: true, force: true }).catch(() => {}); }
  const keep = Math.max(1, opts.keep ?? (Number(process.env.KERN_BACKUP_KEEP) || 10));
  for (const old of (await listBackups()).slice(keep)) await fs.rm(path.join(dirBackups(), old.name), { recursive: true, force: true });
  return { name, files: files.size };
}

export function makeBackup(opts: Parameters<typeof makeBackupInternal>[0] = {}) { return serial(() => makeBackupInternal(opts)); }

/** Restaura una copia (antes guarda el estado actual por si te arrepientes) */
export function restoreBackup(name: string): Promise<{ restored: number; saved: string | null }> { return serial(() => restoreInternal(name)); }
async function restoreInternal(name: string): Promise<{ restored: number; saved: string | null }> {
  if (!/^[\w-]+$/.test(name)) throw new Error("Nombre de copia no válido");
  const src = path.join(dirBackups(), name);
  const files = await collectFrom(src, true);
  if (!files.size) throw new Error("La copia está vacía o no existe");
  for (const [rel, buf] of files) if (rel.startsWith("layouts/")) { const result = await protectSqlLayout(JSON.parse(buf.toString())); files.set(rel, Buffer.from(JSON.stringify(result.data, null, 2))); }
  const originals = new Map<string, Buffer | null>();
  for (const rel of files.keys()) originals.set(rel, await readBounded(path.join(KERN_HOME, rel)).catch(e => { if (e.code === "ENOENT") return null; throw e; }));
  const saved = (await makeBackupInternal({ force: true, label: "previa" })).name;
  const applied: string[] = [];
  try {
    for (const [rel, buf] of files) { await atomicPrivateWrite(path.join(KERN_HOME, rel), buf); applied.push(rel); }
  } catch (e) {
    const failures: string[] = [];
    for (const rel of applied.reverse()) try {
      const old = originals.get(rel);
      if (old == null) await fs.rm(path.join(KERN_HOME, rel), { force: true }); else await atomicPrivateWrite(path.join(KERN_HOME, rel), old);
    } catch { failures.push(rel); }
    if (failures.length) throw new Error("Restauración incompleta; revisar copia previa " + (saved ?? "no disponible"));
    throw e;
  }
  return { restored: files.size, saved };
}
