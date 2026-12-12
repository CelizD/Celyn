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
