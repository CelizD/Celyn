// Copia de seguridad automática de layouts y ajustes. Solo se copian archivos de configuración sin secretos:
// nunca secrets.json, master.key, historial de terminales ni la auditoría.
import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { KERN_HOME, loadLayout, protectSqlLayout } from "./layouts.js";

const FILES = ["settings.json", "macros.json", "hooks.json", "chains.json", "tasks.json", "time.json"];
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
    const layout = await loadLayout(f.slice(0, -5)); if (layout !== null) out.set("layouts/" + f, Buffer.from(JSON.stringify(layout, null, 2)));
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
  for (const [rel, buf] of files) { await fs.mkdir(path.dirname(path.join(base, rel)), { recursive: true }); await fs.writeFile(path.join(base, rel), buf, { mode: 0o600 }); }
  const keep = Math.max(1, opts.keep ?? (Number(process.env.KERN_BACKUP_KEEP) || 10));
  for (const old of (await listBackups()).slice(keep)) await fs.rm(path.join(dirBackups(), old.name), { recursive: true, force: true });
  return { name, files: files.size };
}

/** Restaura una copia (antes guarda el estado actual por si te arrepientes) */
export async function restoreBackup(name: string): Promise<{ restored: number; saved: string | null }> {
  if (!/^[\w-]+$/.test(name)) throw new Error("Nombre de copia no válido");
  const src = path.join(dirBackups(), name);
  const files = await collectFrom(src);
  if (!files.size) throw new Error("La copia está vacía o no existe");
  for (const [rel, buf] of files) if (rel.startsWith("layouts/")) { const result = await protectSqlLayout(JSON.parse(buf.toString())); files.set(rel, Buffer.from(JSON.stringify(result.data, null, 2))); }
  const saved = (await makeBackup({ force: true, label: "previa" })).name;
  for (const [rel, buf] of files) { await fs.mkdir(path.dirname(path.join(KERN_HOME, rel)), { recursive: true }); await fs.writeFile(path.join(KERN_HOME, rel), buf); }
  return { restored: files.size, saved };
}
