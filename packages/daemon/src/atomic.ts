import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

/** En Windows el renombrado falla un instante si otro programa (antivirus, indexador) tiene el archivo abierto: reintentar antes de rendirse */
async function renameRetry(from: string, to: string) {
  for (let i = 0; ; i++) {
    try { await fs.rename(from, to); return; }
    catch (e) { const c = (e as NodeJS.ErrnoException)?.code; if (i >= 4 || (c !== "EPERM" && c !== "EBUSY" && c !== "EACCES")) throw e; await new Promise((r) => setTimeout(r, 25 * (i + 1))); }
  }
}

const chains = new Map<string, Promise<unknown>>();
/** Ejecuta de una en una las operaciones sobre un mismo archivo: dos «leer, cambiar y guardar» a la vez no se pisan */
export function locked<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(file) ?? Promise.resolve()).then(fn, fn);
  const settled = next.then(() => {}, () => {});
  chains.set(file, settled);
  void settled.then(() => { if (chains.get(file) === settled) chains.delete(file); });
  return next;
}

/** Lee JSON; solo usa `fallback` si el archivo no existe. Uno dañado da error en vez de darse por vacío y acabar sobrescrito */
export async function readJsonFile<T>(file: string, fallback: T): Promise<T> {
  let raw: string;
  try { raw = await fs.readFile(file, "utf8"); } catch (e: any) { if (e?.code === "ENOENT") return fallback; throw e; }
  try { return JSON.parse(raw); } catch { throw new Error(`${path.basename(file)} está dañado (no es JSON válido): corrígelo o restaura una copia de seguridad`); }
}

/** Same-directory, exclusive temp file. Never truncate the original on failure. */
export async function atomicPrivateWrite(file: string, data: string) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  file = await fs.realpath(file).catch(() => file); // un enlace simbólico (p. ej. a tus dotfiles) se conserva
  const tmp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    const h = await fs.open(tmp, "wx", 0o600);
    try { await h.writeFile(data, "utf8"); await h.sync(); } finally { await h.close(); }
    await renameRetry(tmp, file);
  } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
}

/** Si `file` existe pero no es JSON válido, guarda una copia `.corrupt-<fecha>` antes de que se sobrescriba. */
export async function preserveCorrupt(file: string): Promise<string | null> {
  const raw = await fs.readFile(file, "utf8").catch(() => null);
  if (raw === null) return null;
  try { JSON.parse(raw); return null; } catch {}
  const dest = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  await atomicPrivateWrite(dest, raw);
  return dest;
}

/**
 * Guarda un archivo del usuario (código fuente) sin dejarlo nunca truncado: escribe un temporal en la misma carpeta y lo
 * renombra. Conserva el modo del archivo existente y, si es un enlace simbólico, escribe en su destino (el enlace sigue
 * existiendo). Si el sistema no permite renombrar (p. ej. Windows con el archivo abierto por otro programa) vuelve a la escritura directa.
 */
export async function atomicUserWrite(file: string, data: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  let target = file, mode: number | null = null;
  try { target = await fs.realpath(file); mode = (await fs.stat(target)).mode & 0o7777; } catch {}
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomUUID()}.tmp`);
  try {
    const h = await fs.open(tmp, "wx", mode ?? 0o666);
    try { await h.writeFile(data, "utf8"); if (mode !== null) await h.chmod(mode).catch(() => {}); await h.sync(); } finally { await h.close(); }
    await renameRetry(tmp, target);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "EPERM" || code === "EBUSY" || code === "EXDEV" || code === "EACCES") { await fs.writeFile(target, data, "utf8"); return; }
    throw e;
  } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
}
