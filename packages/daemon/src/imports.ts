// Clausura de imports relativos de un archivo JS/TS, para que el editor pueda resolver definiciones entre archivos.
import fs from "node:fs/promises";
import path from "node:path";
import { builtinModules } from "node:module";

const EXTS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const SRC = /\.(?:[cm]?[jt]sx?)$/;
export const LIMITS = { files: 60, bytes: 600_000, depth: 4, typeFiles: 120, typeBytes: 1_500_000, packages: 25 };

/** Especificadores relativos ("./x", "../y") que aparecen en el código */
export function relativeSpecs(code: string): string[] {
  const out = new Set<string>();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"'\n]*|\.{1,2})["']/g;
  for (let m; (m = re.exec(code)); ) out.add(m[1]);
  return [...out];
}

async function isFile(p: string) { try { return (await fs.stat(p)).isFile(); } catch { return false; } }

/** Resuelve un especificador relativo a un archivo real (acepta ".js" que apunta a ".ts" y carpetas con index) */
export async function resolveSpec(fromFile: string, spec: string): Promise<string | null> {
  const base = path.resolve(path.dirname(fromFile), spec);
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/, "");
  const cands = [base, ...EXTS.map((e) => base + e), ...(stem !== base ? EXTS.map((e) => stem + e) : []), ...EXTS.map((e) => path.join(base, "index" + e))];
  for (const c of cands) if (await isFile(c)) return c;
  return null;
}

/** Archivos alcanzables desde `entry` por imports relativos (sin incluir el propio entry), con límites de cantidad, tamaño y profundidad */
export async function collectImports(entry: string): Promise<{ path: string; content: string }[]> {
  const rel = await collectRelative(entry);
  return [...rel, ...(await collectTypes([entry, ...rel.map((f) => f.path)], new Set([entry, ...rel.map((f) => f.path)])))];
}

async function collectRelative(entry: string): Promise<{ path: string; content: string }[]> {
  const seen = new Set<string>([entry]);
  const out: { path: string; content: string }[] = [];
  let bytes = 0;
  let level = [entry];
  for (let depth = 0; depth < LIMITS.depth && level.length; depth++) {
    const next: string[] = [];
    for (const f of level) {
      let code: string;
      try { code = await fs.readFile(f, "utf8"); } catch { continue; }
      for (const spec of relativeSpecs(code)) {
        const r = await resolveSpec(f, spec);
        if (!r || seen.has(r) || !SRC.test(r) && !r.endsWith(".json")) continue;
        if (r.split(path.sep).includes("node_modules")) continue;
        seen.add(r);
        let c: string;
        try { c = await fs.readFile(r, "utf8"); } catch { continue; }
        if (out.length >= LIMITS.files || bytes + c.length > LIMITS.bytes) return out;
        bytes += c.length;
        out.push({ path: r, content: c });
        next.push(r);
      }
    }
    level = next;
  }
  return out;
}

/** Nombre del paquete de un especificador ("@a/b/c" → "@a/b", "x/y" → "x"), o null si es relativo o de Node */
export function packageName(spec: string): string | null {
  if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) return null;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  return !name || builtinModules.includes(name) ? null : name;
}

const bareSpecs = (code: string) => {
  const out = new Set<string>();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"'\n]+)["']/g;
  for (let m; (m = re.exec(code)); ) { const n = packageName(m[1]); if (n) out.add(n); }
  return [...out];
};

async function findPackageDir(fromDir: string, name: string): Promise<string | null> {
  for (let d = fromDir; ; d = path.dirname(d)) {
    const c = path.join(d, "node_modules", name);
    try { if ((await fs.stat(c)).isDirectory()) return c; } catch { /* sigue subiendo */ }
    if (path.dirname(d) === d) return null;
  }
}

/** Archivo de tipos de un paquete: `types`/`typings`, `main` con .d.ts, index.d.ts; si no, @types/<nombre> */
async function typesEntry(pkgDir: string): Promise<string | null> {
  try {
    const j = JSON.parse(await fs.readFile(path.join(pkgDir, "package.json"), "utf8"));
    const rel = j.types ?? j.typings ?? (typeof j.main === "string" ? j.main.replace(/\.[cm]?jsx?$/, "") + ".d.ts" : null);
    for (const r of [rel, "index.d.ts"]) if (r) { const f = path.resolve(pkgDir, r); if (await isFile(f)) return f; }
  } catch { /* sin package.json */ }
  return (await isFile(path.join(pkgDir, "index.d.ts"))) ? path.join(pkgDir, "index.d.ts") : null;
}

/** Tipos (.d.ts) de los paquetes que importan los archivos dados, con sus package.json para que TypeScript los resuelva */
export async function collectTypes(files: string[], seen: Set<string>): Promise<{ path: string; content: string }[]> {
  const out: { path: string; content: string }[] = [];
  let bytes = 0, pkgs = 0;
  const add = async (f: string) => {
    if (seen.has(f) || out.length >= LIMITS.typeFiles) return false;
    let c: string; try { c = await fs.readFile(f, "utf8"); } catch { return false; }
    if (bytes + c.length > LIMITS.typeBytes) return false;
    bytes += c.length; seen.add(f); out.push({ path: f, content: c });
    return true;
  };
  const done = new Set<string>();
  for (const file of files) {
    let code: string; try { code = await fs.readFile(file, "utf8"); } catch { continue; }
    for (const name of bareSpecs(code)) {
      if (done.has(name) || pkgs >= LIMITS.packages) continue;
      done.add(name);
      const dir = path.dirname(file);
      const direct = await findPackageDir(dir, name);
      const typed = direct && (await typesEntry(direct));
      const at = typed ? null : await findPackageDir(dir, "@types/" + (name.startsWith("@") ? name.slice(1).replace("/", "__") : name));
      const pkgDir = typed ? direct : at;
      const entry = typed ?? (at ? await typesEntry(at) : null);
      if (!pkgDir || !entry) continue;
      pkgs++;
      await add(path.join(pkgDir, "package.json"));
      // clausura de imports relativos dentro de los .d.ts del paquete
      const queue = [entry]; await add(entry);
      for (let i = 0; i < queue.length && i < LIMITS.typeFiles; i++) {
        let t: string; try { t = await fs.readFile(queue[i], "utf8"); } catch { continue; }
        for (const spec of relativeSpecs(t)) {
          const r = await resolveSpec(queue[i], spec);
          if (r && /\.d\.[cm]?ts$/.test(r) && !seen.has(r) && (await add(r))) queue.push(r);
        }
      }
    }
  }
  return out;
}
