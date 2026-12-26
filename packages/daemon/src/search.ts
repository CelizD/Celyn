import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { expand } from "./project.js";
import { KERN_HOME } from "./layouts.js";
import { atomicPrivateWrite } from "./atomic.js";

const SKIP = new Set([".git", "node_modules", "dist", ".next", "build", "coverage", "__pycache__", ".venv", "target"]);
const MAX_FILE = 1_000_000;

export interface SearchOpts { regex?: boolean; caseSensitive?: boolean; include?: string; max?: number }
export interface Match { file: string; path: string; line: number; col: number; text: string }

const flagsOf = (o: SearchOpts) => (o.caseSensitive ? "g" : "gi");
function source(q: string, o: SearchOpts) {
  if (!q) throw new Error("Escribe qué buscar");
  const src = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  new RegExp(src, flagsOf(o)); // no válida: el error sale aquí
  return src;
}

// Una expresión como (a+)+$ puede tardar años en un solo renglón, y JavaScript no permite interrumpirla: se evalúa en otro hilo
// que se puede parar, y así el daemon (terminales, agentes…) sigue respondiendo. Código en texto: vale igual con tsx y empaquetado.
const WORKER = `
const { parentPort, workerData: w } = require("node:worker_threads");
const re = new RegExp(w.src, w.flags);
parentPort.on("message", ({ text, max }) => {
  const lines = text.split("\\n");
  if (w.repl === undefined) {
    const hits = [];
    for (let i = 0; i < lines.length && hits.length < max; i++) {
      re.lastIndex = 0;
      const m = re.exec(lines[i].replace(/\\r$/, ""));
      if (m) hits.push([i, m.index]);
    }
    return parentPort.postMessage(hits);
  }
  let n = 0;
  const one = (line) => line.replace(re, (...a) => {
    n++;
    const groups = a.findIndex((x) => typeof x === "number"); // [coincidencia, ...grupos, posición, texto]
    return w.regex ? w.repl.replace(/\\$(\\$|\\d+|&)/g, (m, g) => (g === "$" ? "$" : g === "&" ? a[0] : +g < groups ? a[+g] ?? "" : m)) : w.repl;
  });
  // línea a línea, igual que la búsqueda: se cambia lo mismo que se enseñó
  const out = lines.map((l) => (l.endsWith("\\r") ? one(l.slice(0, -1)) + "\\r" : one(l))).join("\\n");
  parentPort.postMessage({ n, out });
});`;
const FILE_MS = 3000;
function scanner(q: string, o: SearchOpts, repl?: string) {
  const w = new Worker(WORKER, { eval: true, execArgv: [], workerData: { src: source(q, o), flags: flagsOf(o), regex: !!o.regex, repl } });
  const ready = new Promise<void>((res, rej) => { w.once("online", res); w.once("error", rej); });
  ready.catch(() => {});
  return {
    async run<T>(text: string, file: string, max = 0): Promise<T> {
      await ready; // el arranque del hilo no cuenta como tiempo de búsqueda
      return new Promise<T>((res, rej) => {
        const done = () => { clearTimeout(t); w.off("message", ok); w.off("error", bad); };
        const ok = (m: T) => { done(); res(m); }, bad = (e: Error) => { done(); rej(e); };
        const t = setTimeout(() => { done(); void w.terminate(); rej(new Error(`La expresión tarda demasiado en ${file}: simplifícala (suele pasar con repeticiones dentro de repeticiones, como (a+)+)`)); }, FILE_MS);
        w.once("message", ok); w.once("error", bad);
        w.postMessage({ text, max });
      });
    },
    close: () => void w.terminate(),
  };
}
const globRe = (inc?: string) => {
  const parts = (inc ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  return new RegExp("^(" + parts.map((g) => g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".")).join("|") + ")$", "i");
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
  const inc = globRe(o.include);
  const max = Math.min(Number(o.max) || 500, 2000);
  const matches: Match[] = [];
  let files = 0, truncated = false;
  const scan = scanner(q, o);
  try { for await (const file of walk(root)) {
    if (inc && !inc.test(path.basename(file))) continue;
    const text = await readText(file);
    if (text === null) continue;
    const lines = text.split("\n");
    const rel = path.relative(root, file).split(path.sep).join("/");
    const hits = await scan.run<[number, number][]>(text, rel, max - matches.length);
    for (const [i, col] of hits) matches.push({ file: rel, path: file, line: i + 1, col: col + 1, text: lines[i].trim().slice(0, 300) });
    if (matches.length >= max) { truncated = true; break; }
    if (hits.length) files++;
  } } finally { scan.close(); }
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
  const scan = scanner(q, o, repl);
  let replacements = 0, skipped = 0;
  const undo: UndoEntry[] = [];
  // primero se calcula todo: si un archivo no vale, no se ha tocado ninguno
  try { for (const rel of files) {
    const file = path.resolve(root, rel);
    if (!file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) throw new Error("Archivo fuera del proyecto: " + rel);
    const text = await readText(file);
    if (text === null) continue;
    const { n, out } = await scan.run<{ n: number; out: string }>(text, rel);
    if (!n || out === text) continue;
    if (!(await fs.readFile(file)).equals(Buffer.from(text))) { skipped++; continue; } // no es UTF-8: reescribirlo lo estropearía
    undo.push({ file, before: text, after: out }); replacements += n;
  } } finally { scan.close(); }
  if (undo.length) {
    await atomicPrivateWrite(UNDO, JSON.stringify(undo)); // antes de tocar nada: siempre se puede deshacer
    for (const u of undo) await fs.writeFile(u.file, u.after);
  }
  return { changed: undo.length, replacements, ...(skipped ? { skipped } : {}) };
}
