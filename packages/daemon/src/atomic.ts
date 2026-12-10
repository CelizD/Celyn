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
