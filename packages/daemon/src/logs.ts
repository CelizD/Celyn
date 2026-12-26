import fs from "node:fs/promises";
import { expand } from "./project.js";

/** Bytes que se pueden decodificar sin partir la última letra */
export function wholeUtf8(b: Buffer): number {
  for (let i = 1; i <= Math.min(3, b.length); i++) {
    const c = b[b.length - i];
    if ((c & 0xc0) === 0x80) continue; // continuación: sigue buscando el primer byte
    const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
    return need > i ? b.length - i : b.length;
  }
  return b.length;
}

/** Lee lo nuevo de un archivo desde `offset` (como tail -f). offset<0 → las últimas `tail` bytes. Detecta rotación/truncado. */
export async function readLog(file: string, offset: number, tail = 20_000) {
  const p = expand(file);
  const st = await fs.stat(p);
  if (!st.isFile()) throw new Error("No es un archivo");
  if (!Number.isFinite(offset)) offset = -1;
  let start = offset < 0 || offset > st.size ? Math.max(0, st.size - tail) : offset;
  const reset = offset > st.size; // el archivo se truncó o rotó
  const len = Math.min(st.size - start, 200_000);
  const fh = await fs.open(p, "r");
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    const n = wholeUtf8(buf.subarray(0, bytesRead)); // una letra partida se lee entera en la próxima vuelta
    let text = buf.toString("utf8", 0, n);
    if (offset < 0 && start > 0) text = text.slice(text.indexOf("\n") + 1); // descarta la línea cortada
    return { text, offset: start + n, size: st.size, reset };
  } finally { await fh.close(); }
}
