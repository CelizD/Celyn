// Guardado de archivos del usuario: nunca visible truncado, conserva modo y enlaces simbólicos, no deja temporales.
import { test, expect } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicUserWrite } from "./atomic.js";

const tmpdir = () => fs.mkdtemp(path.join(os.tmpdir(), "kern-aw-"));

test("un lector concurrente nunca ve el archivo vacío ni a medias", async () => {
  // En Windows un lector con el archivo abierto impide el renombrado y se recurre a la escritura directa (límite documentado, doc 30).
  if (process.platform === "win32") return;
  const d = await tmpdir(); const f = path.join(d, "a.ts");
  const A = "a".repeat(200_000) + "\n", B = "b".repeat(200_000) + "\n";
  await fs.writeFile(f, A);
  let stop = false; const seen = new Set<string>();
  const reader = (async () => { while (!stop) { const t = fsSync.readFileSync(f, "utf8"); seen.add(t === A ? "A" : t === B ? "B" : "otro:" + t.length); await new Promise((r) => setImmediate(r)); } })();
  for (let i = 0; i < 30; i++) await atomicUserWrite(f, i % 2 ? A : B);
  stop = true; await reader;
  expect([...seen].filter((x) => x.startsWith("otro"))).toEqual([]);
});

test("conserva el modo, escribe en el destino de un enlace simbólico y no deja temporales", async () => {
  if (process.platform === "win32") return; // modos y enlaces POSIX
  const d = await tmpdir(); const real = path.join(d, "real.sh"), link = path.join(d, "link.sh");
  await fs.writeFile(real, "v1\n", { mode: 0o755 }); await fs.chmod(real, 0o755); await fs.symlink(real, link);
  await atomicUserWrite(link, "v2\n");
  expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
  expect(await fs.readFile(real, "utf8")).toBe("v2\n");
  expect((await fs.stat(real)).mode & 0o777).toBe(0o755);
  expect((await fs.readdir(d)).sort()).toEqual(["link.sh", "real.sh"]);
});

test("crea carpetas y archivos nuevos, y un error deja el original intacto", async () => {
  const d = await tmpdir(); const f = path.join(d, "x", "y", "n.txt");
  await atomicUserWrite(f, "hola"); expect(await fs.readFile(f, "utf8")).toBe("hola");
  const dir = path.join(d, "dir"); await fs.mkdir(dir);
  await expect(atomicUserWrite(dir, "x")).rejects.toBeTruthy(); // es una carpeta
  expect((await fs.readdir(d)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});
