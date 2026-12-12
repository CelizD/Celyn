import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

/** Same-directory, exclusive temp file. Never truncate the original on failure. */
export async function atomicPrivateWrite(file: string, data: string) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    const h = await fs.open(tmp, "wx", 0o600);
    try { await h.writeFile(data, "utf8"); await h.sync(); } finally { await h.close(); }
    await fs.rename(tmp, file);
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
    for (let i = 0; ; i++) { // en Windows el renombrado falla un instante si otro programa tiene el archivo abierto: reintentar antes de rendirse
      try { await fs.rename(tmp, target); break; }
      catch (e) { const c = (e as NodeJS.ErrnoException)?.code; if (i >= 4 || (c !== "EPERM" && c !== "EBUSY" && c !== "EACCES")) throw e; await new Promise((r) => setTimeout(r, 25 * (i + 1))); }
    }
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "EPERM" || code === "EBUSY" || code === "EXDEV" || code === "EACCES") { await fs.writeFile(target, data, "utf8"); return; }
    throw e;
  } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
}
