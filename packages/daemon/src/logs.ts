import fs from "node:fs/promises";
import { expand } from "./project.js";

/** Lee lo nuevo de un archivo desde `offset` (como tail -f). offset<0 → las últimas `tail` bytes. Detecta rotación/truncado. */
export async function readLog(file: string, offset: number, tail = 20_000) {
  const p = expand(file);
  const st = await fs.stat(p);
  if (!st.isFile()) throw new Error("No es un archivo");
  let start = offset < 0 || offset > st.size ? Math.max(0, st.size - tail) : offset;
  const reset = offset > st.size; // el archivo se truncó o rotó
  const len = Math.min(st.size - start, 200_000);
  const fh = await fs.open(p, "r");
  try {
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, start);
    let text = buf.toString("utf8");
    if (offset < 0 && start > 0) text = text.slice(text.indexOf("\n") + 1); // descarta la línea cortada
    return { text, offset: start + len, size: st.size, reset };
  } finally { await fh.close(); }
}
