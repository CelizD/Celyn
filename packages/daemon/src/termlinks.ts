// Enlaces de la terminal: carpeta actual de la sesión y resolución de rutas que aparecen en la salida.
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";

/** Carpeta actual del proceso: /proc en Linux, lsof en macOS; en Windows no hay forma fiable, se usa la inicial */
export async function liveCwd(pid: number, fallback: string): Promise<string> {
  try {
    if (process.platform === "linux") return await fs.readlink(`/proc/${pid}/cwd`);
    if (process.platform === "darwin") {
      const out = await new Promise<string>((res, rej) => execFile("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { timeout: 3000 }, (e, o) => (e ? rej(e) : res(o))));
      const n = out.split("\n").find((l) => l.startsWith("n"));
      if (n) return n.slice(1);
    }
  } catch { /* usa la carpeta inicial */ }
  return fallback;
}

/** Devuelve la ruta absoluta de un archivo mencionado en la salida, probando cada carpeta base. Solo archivos que existen. */
export async function resolveTerminalPath(bases: string[], raw: string): Promise<string | null> {
  let p = raw.trim().replace(/^["'`(\[]+|["'`)\],;:]+$/g, "");
  if (!p || p.includes("\0")) return null;
  if (p.startsWith("~")) p = path.join(os.homedir(), p.slice(1));
  const candidates = path.isAbsolute(p) || /^[a-zA-Z]:[\\/]/.test(p) ? [p] : [...bases.map((b) => path.resolve(b, p)), ...bases.map((b) => path.resolve(b, p.replace(/^[ab]\//, "")))];
  for (const c of candidates) {
    try { if ((await fs.stat(c)).isFile()) return c; } catch { /* siguiente */ }
  }
  return null;
}
