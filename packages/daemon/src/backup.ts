import { envv } from "./env.js";
// Copia de seguridad automática de layouts y ajustes. Solo se copian archivos de configuración sin secretos:
// nunca secrets.json, master.key, historial de terminales ni la auditoría.
import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { KERN_HOME, layoutName, loadLayout, protectSqlLayout } from "./layouts.js";
import { atomicPrivateWrite, locked } from "./atomic.js";

const FILES = ["settings.json", "macros.json", "hooks.json", "chains.json", "tasks.json", "time.json"];
const MANIFEST = "manifest.json";
const dirBackups = () => path.join(KERN_HOME, "backups");
export const stamp = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;

async function collect(): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const f of FILES) { try { out.set(f, await fs.readFile(path.join(KERN_HOME, f))); } catch {} }
  const layouts = await fs.readdir(path.join(KERN_HOME, "layouts")).catch((e: any) => { if (e?.code === "ENOENT") return []; throw e; });
  for (const f of layouts) if (f.endsWith(".json")) {
    // An invalid legacy file is not safe to copy; leave it untouched. A locked valid layout aborts the backup.
    const raw = await fs.readFile(path.join(KERN_HOME, "layouts", f), "utf8");
    try { JSON.parse(raw); } catch { continue; }
    const layout = await loadLayout(layoutName(f)); if (layout !== null) out.set("layouts/" + f, Buffer.from(JSON.stringify(layout, null, 2)));
  }
  return out;
}
const digest = (m: Map<string, Buffer>) => { const h = crypto.createHash("sha256"); for (const k of [...m.keys()].sort()) { h.update(k); h.update(m.get(k)!); } return h.digest("hex"); };

export async function listBackups(): Promise<{ name: string; files: number }[]> {
  try {
    const names = (await fs.readdir(dirBackups())).filter((n) => /^\d{8}-\d{6}/.test(n)).sort().reverse();
    return Promise.all(names.map(async (name) => ({ name, files: (await collectFrom(path.join(dirBackups(), name))).size })));
  } catch { return []; }
}
async function collectFrom(dir: string): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const f of FILES) { try { out.set(f, await fs.readFile(path.join(dir, f))); } catch {} }
  try { for (const f of await fs.readdir(path.join(dir, "layouts"))) out.set("layouts/" + f, await fs.readFile(path.join(dir, "layouts", f))); } catch {}
  return out;
}

/** Hace una copia si algo cambió desde la última (o si force). Conserva solo las `keep` más recientes. */
export async function makeBackup(opts: { force?: boolean; keep?: number; now?: Date; label?: string } = {}): Promise<{ name: string | null; files: number }> {
  const files = await collect();
  if (!files.size) return { name: null, files: 0 };
  const last = (await listBackups())[0];
  if (!opts.force && last && digest(await collectFrom(path.join(dirBackups(), last.name))) === digest(files)) return { name: null, files: files.size };
  let name = stamp(opts.now) + (opts.label ? `-${opts.label.replace(/[^a-z0-9]/gi, "").slice(0, 12)}` : "");
  for (let i = 2; await fs.stat(path.join(dirBackups(), name)).then(() => true, () => false); i++) name = `${stamp(opts.now)}-${i}`;
  const base = path.join(dirBackups(), name);
  // Se prepara en un directorio temporal con manifiesto SHA-256 y solo entonces se renombra: una copia a medias nunca aparece como válida.
  const staging = path.join(dirBackups(), `.tmp-${crypto.randomUUID()}`);
  try {
    const manifest: Record<string, string> = {};
    for (const [rel, buf] of files) {
      await fs.mkdir(path.dirname(path.join(staging, rel)), { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(staging, rel), buf, { mode: 0o600 });
      manifest[rel] = crypto.createHash("sha256").update(buf).digest("hex");
    }
    await fs.writeFile(path.join(staging, MANIFEST), JSON.stringify({ version: 1, files: manifest }, null, 2), { mode: 0o600 });
    await fs.rename(staging, base);
  } catch (e) { await fs.rm(staging, { recursive: true, force: true }).catch(() => {}); throw e; }
  const keep = Math.max(1, opts.keep ?? (Number(envv("BACKUP_KEEP")) || 10));
  for (const old of (await listBackups()).slice(keep)) await fs.rm(path.join(dirBackups(), old.name), { recursive: true, force: true });
  return { name, files: files.size };
}

/** Comprueba una copia: manifiesto (si existe) coincide byte a byte y todo el JSON es válido. Lanza antes de tocar nada. */
export async function verifyBackup(name: string): Promise<{ files: Map<string, Buffer>; legacy: boolean }> {
  if (!/^[\w-]+$/.test(name)) throw new Error("Nombre de copia no válido");
  const src = path.join(dirBackups(), name);
  const files = await collectFrom(src);
  if (!files.size) throw new Error("La copia está vacía o no existe");
  const raw = await fs.readFile(path.join(src, MANIFEST), "utf8").catch(() => null);
  let legacy = raw === null;
  if (raw !== null) {
    let m: { files?: Record<string, string> };
    try { m = JSON.parse(raw); } catch { throw new Error("Copia dañada: manifiesto ilegible"); }
    const expected = m.files ?? {};
    for (const rel of Object.keys(expected)) if (!files.has(rel)) throw new Error(`Copia dañada: falta ${rel}`);
    for (const [rel, buf] of files) {
      if (expected[rel] === undefined) throw new Error(`Copia dañada: archivo no registrado ${rel}`);
      if (crypto.createHash("sha256").update(buf).digest("hex") !== expected[rel]) throw new Error(`Copia dañada: la huella de ${rel} no coincide`);
    }
  }
  for (const [rel, buf] of files) { try { JSON.parse(buf.toString()); } catch { throw new Error(`Copia dañada: ${rel} no es JSON válido`); } }
  return { files, legacy };
}

/** Restaura una copia verificada (antes guarda el estado actual por si te arrepientes). Cada archivo se escribe de forma atómica. */
export async function restoreBackup(name: string): Promise<{ restored: number; saved: string | null; legacy: boolean }> {
  const { files, legacy } = await verifyBackup(name);
  for (const [rel, buf] of files) if (rel.startsWith("layouts/")) { const result = await protectSqlLayout(JSON.parse(buf.toString())); files.set(rel, Buffer.from(JSON.stringify(result.data, null, 2))); }
  const saved = (await makeBackup({ force: true, label: "previa" })).name;
  for (const [rel, buf] of files) { const f = path.join(KERN_HOME, rel); await locked(f, () => atomicPrivateWrite(f, buf.toString())); }
  return { restored: files.size, saved, legacy };
}
