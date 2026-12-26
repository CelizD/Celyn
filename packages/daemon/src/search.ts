import fs from "node:fs/promises";
import path from "node:path";
import { expand } from "./project.js";
import { KERN_HOME } from "./layouts.js";
import { atomicPrivateWrite } from "./atomic.js";

const SKIP = new Set([".git", "node_modules", "dist", ".next", "build", "coverage", "__pycache__", ".venv", "target"]);
const MAX_FILE = 1_000_000;

export interface SearchOpts { regex?: boolean; caseSensitive?: boolean; include?: string; max?: number }
export interface Match { file: string; path: string; line: number; col: number; text: string }

function matcher(q: string, o: SearchOpts) {
  if (!q) throw new Error("Escribe qué buscar");
  const src = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(src, o.caseSensitive ? "g" : "gi");
}
const globRe = (inc?: string) => {
  const parts = (inc ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  return new RegExp("^(" + parts.map((g) => g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")).join("|") + ")$", "i");
};

async function* walk(dir: string): AsyncGenerator<string> {
  let ents;
  try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(path.join(dir, e.name)); }
    else if (e.isFile() && e.name !== ".git") yield path.join(dir, e.name);
  }
}

async function readText(file: string): Promise<string | null> {
  try {
    const st = await fs.stat(file);
    if (st.size > MAX_FILE) return null;
    const buf = await fs.readFile(file);
    if (buf.subarray(0, 4096).includes(0)) return null; // binario
    return buf.toString("utf8");
  } catch { return null; }
}

export async function searchFiles(cwd: string, q: string, o: SearchOpts = {}) {
  const root = expand(cwd || "~");
  const re = matcher(q, o);
  const inc = globRe(o.include);
  const max = Math.min(Number(o.max) || 500, 2000);
  const matches: Match[] = [];
  let files = 0, truncated = false;
  outer: for await (const file of walk(root)) {
    if (inc && !inc.test(path.basename(file))) continue;
    const text = await readText(file);
    if (text === null) continue;
    const lines = text.split("\n");
    let hit = false;
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      const m = re.exec(lines[i].replace(/\r$/, ""));
      if (!m) continue;
      hit = true;
      matches.push({ file: path.relative(root, file).split(path.sep).join("/"), path: file, line: i + 1, col: m.index + 1, text: lines[i].trim().slice(0, 300) });
      if (matches.length >= max) { truncated = true; break outer; }
    }
    if (hit) files++;
  }
  return { root, matches, files, truncated };
}

/** Reemplaza en los archivos indicados (rutas relativas a cwd; nunca fuera de cwd) */
const UNDO = path.join(KERN_HOME, "undo-replace.json");
interface UndoEntry { file: string; before: string; after: string }

/** Deshace el último «Reemplazar»: solo restaura los archivos que no se han vuelto a tocar desde entonces */
export async function undoReplace() {
  let entries: UndoEntry[];
  try { entries = JSON.parse(await fs.readFile(UNDO, "utf8")); } catch { throw new Error("No hay ningún reemplazo que deshacer"); }
  let restored = 0, skipped = 0;
  for (const e of entries) {
    const cur = await readText(e.file);
    if (cur === e.after) { await fs.writeFile(e.file, e.before); restored++; } else skipped++;
  }
  await fs.rm(UNDO, { force: true });
  return { restored, skipped };
}

export async function replaceFiles(cwd: string, q: string, repl: string, o: SearchOpts, files: string[]) {
  const root = expand(cwd || "~");
  const re = matcher(q, o);
  let replacements = 0, skipped = 0;
  const undo: UndoEntry[] = [];
  // primero se calcula todo: si un archivo no vale, no se ha tocado ninguno
  for (const rel of files) {
    const file = path.resolve(root, rel);
    if (!file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) throw new Error("Archivo fuera del proyecto: " + rel);
    const text = await readText(file);
    if (text === null) continue;
    let n = 0;
    const one = (line: string) => line.replace(re, (...a) => {
      n++;
      const groups = a.findIndex((x) => typeof x === "number"); // [coincidencia, ...grupos, posición, texto]
      return o.regex ? repl.replace(/\$(\$|\d+|&)/g, (m, g) => (g === "$" ? "$" : g === "&" ? a[0] : +g < groups ? a[+g] ?? "" : m)) : repl;
    });
    // línea a línea, igual que la búsqueda: se cambia lo mismo que se enseñó
    const out = text.split("\n").map((l) => (l.endsWith("\r") ? one(l.slice(0, -1)) + "\r" : one(l))).join("\n");
    if (!n || out === text) continue;
    if (!(await fs.readFile(file)).equals(Buffer.from(text))) { skipped++; continue; } // no es UTF-8: reescribirlo lo estropearía
    undo.push({ file, before: text, after: out }); replacements += n;
  }
  if (undo.length) {
    await atomicPrivateWrite(UNDO, JSON.stringify(undo)); // antes de tocar nada: siempre se puede deshacer
    for (const u of undo) await fs.writeFile(u.file, u.after);
  }
  return { changed: undo.length, replacements, ...(skipped ? { skipped } : {}) };
}
