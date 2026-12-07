// Clausura de imports relativos de un archivo JS/TS, para que el editor pueda resolver definiciones entre archivos.
import fs from "node:fs/promises";
import path from "node:path";

const EXTS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const SRC = /\.(?:[cm]?[jt]sx?)$/;
export const LIMITS = { files: 60, bytes: 600_000, depth: 4 };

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
