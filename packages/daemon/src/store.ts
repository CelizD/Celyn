// Archivos de datos de Celyn: escritura atómica (nunca queda un archivo a medias) y en orden (sin actualizaciones perdidas).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** Escribe en un temporal y lo renombra: si algo falla a mitad, el archivo anterior sigue intacto */
export async function writeAtomic(file: string, data: string | Buffer, mode?: number) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const target = await fs.realpath(file).catch(() => file); // si es un enlace simbólico, se conserva
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, data, { mode: mode ?? (await fs.stat(target).then((s) => s.mode & 0o777, () => 0o666)) });
    for (let i = 0; ; i++) {
      // en Windows el rename falla un instante si otro proceso (antivirus, indexador) tiene abierto el destino
      try { await fs.rename(tmp, target); return; }
      catch (e: any) { if (i >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(e?.code)) throw e; await new Promise((r) => setTimeout(r, 20 * 2 ** i)); }
    }
  } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
}

const chains = new Map<string, Promise<unknown>>();
/** Ejecuta de una en una las operaciones sobre un mismo archivo (leer-modificar-escribir) */
export function locked<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(file) ?? Promise.resolve()).then(fn, fn);
  const settled = next.then(() => {}, () => {});
  chains.set(file, settled);
  void settled.then(() => { if (chains.get(file) === settled) chains.delete(file); });
  return next;
}

/** Lee JSON; solo usa `fallback` si el archivo no existe. Un archivo dañado o ilegible da error en vez de darse por vacío y acabar sobrescrito */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  let raw: string;
  try { raw = await fs.readFile(file, "utf8"); } catch (e: any) { if (e?.code === "ENOENT") return fallback; throw e; }
  try { return JSON.parse(raw); } catch { throw new Error(`${path.basename(file)} está dañado (no es JSON válido): corrígelo o restaura una copia de seguridad`); }
}
