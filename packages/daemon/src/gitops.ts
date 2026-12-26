// Operaciones de git para el panel de git: preparar, descartar, confirmar, ramas, stash, grafo, blame y conflictos.
import { spawn } from "node:child_process";

/** Ajustes que hacen la salida predecible aunque el usuario tenga otros en su ~/.gitconfig */
export const GIT_BASE = ["-c", "color.ui=false", "-c", "core.quotepath=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false"];

export function run(cwd: string, args: string[], input?: string, okCodes = [0]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("git", [...GIT_BASE, ...(args.includes("--") ? ["--literal-pathspecs"] : []), ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } }); // literal: «[id].ts» es un nombre, no un patrón
    p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8"); // sin esto, una letra partida entre dos trozos se corrompe
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code, signal) => {
      if (okCodes.includes(code ?? -1)) return resolve(out);
      // sin texto de error, el código es la única pista (en Windows git puede terminar mal después de haber hecho su trabajo)
      reject(new Error(err.trim() || [out.trim(), `git ${args.find((a) => /^[a-z]/.test(a) && !a.includes("=")) ?? ""} terminó con ${signal ?? "código " + code}`].filter(Boolean).join("\n")));
    });
    p.stdin.on("error", () => {});
    p.stdin.end(input ?? "");
  });
}

/** Rutas siempre relativas al repo: nada de `..`, rutas absolutas ni opciones */
export function safePath(p: unknown): string {
  const s = String(p ?? "");
  if (!s || s.startsWith("-") || s.startsWith("/") || /^[a-zA-Z]:/.test(s) || s.split(/[\\/]/).includes("..") || s.includes("\0")) throw new Error("Ruta no válida: " + s);
  return s;
}
export function safeRef(r: unknown): string {
  const s = String(r ?? "");
  if (!/^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_./@{}^~#+=,%!-]*$/u.test(s) || s.includes("..")) throw new Error("Nombre no válido: " + s);
  return s;
}

export type FileStatus = { x: string; y: string; path: string; from?: string; status: string; staged: boolean; unstaged: boolean; conflict: boolean };

/** Lee `git status --porcelain=v1 -z`: rutas tal cual, sin comillas ni escapes */
export function parseStatus(out: string): FileStatus[] {
  const parts = out.split("\0");
  const files: FileStatus[] = [];
  for (let i = 0; i < parts.length; i++) {
    const l = parts[i];
    if (l.length < 4) continue;
    const x = l[0], y = l[1];
    const from = /[RC]/.test(x + y) ? parts[++i] : undefined; // en un renombrado, el nombre viejo va en el campo siguiente
    const conflict = x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D");
    files.push({ x, y, path: l.slice(3), ...(from ? { from } : {}), status: l.slice(0, 2), conflict, staged: !conflict && x !== " " && x !== "?", unstaged: !conflict && (y !== " " || x === "?") });
  }
  return files;
}

export async function status(cwd: string) {
  const branch = (await run(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
  const files = parseStatus(await run(cwd, ["status", "--porcelain=v1", "-z", "-uall"]));
  const log = (await run(cwd, ["log", "--oneline", "-n", "10"]).catch(() => "")).split("\n").filter(Boolean);
  const upstream = (await run(cwd, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]).catch(() => "")).trim().split(/\s+/).map(Number);
  const root = (await run(cwd, ["rev-parse", "--show-toplevel"]).catch(() => cwd)).trim();
  return { root, branch, files, log, behind: upstream[0] || 0, ahead: upstream[1] || 0 };
}

/** Diff de un archivo: sin preparar (worktree) o ya preparado (index) */
export async function fileDiff(cwd: string, file: string, staged: boolean, untracked: boolean) {
  const p = safePath(file);
  // --no-index sale con código 1 cuando hay diferencias, que aquí es lo normal
  if (untracked) return run(cwd, ["diff", "--no-ext-diff", "--no-index", "--", process.platform === "win32" ? "NUL" : "/dev/null", p], undefined, [0, 1]);
  return run(cwd, ["diff", "--no-ext-diff", ...(staged ? ["--cached"] : []), "--", p]);
}

export const stage = (cwd: string, paths: string[]) => run(cwd, ["add", "--", ...paths.map(safePath)]);
export async function unstage(cwd: string, paths: string[]) {
  const ps = paths.map(safePath);
  // `rm --cached` solo vale antes del primer commit: con historial dejaría preparado un borrado
  const hasHead = await run(cwd, ["rev-parse", "--verify", "-q", "HEAD"]).then(() => true, () => false);
  return run(cwd, hasHead ? ["reset", "-q", "HEAD", "--", ...ps] : ["rm", "--cached", "-r", "-q", "--", ...ps]);
}

export async function discard(cwd: string, p: string, untracked: boolean) {
  const f = safePath(p);
  if (untracked) return run(cwd, ["clean", "-f", "-q", "--", f]);
  return run(cwd, ["checkout", "--", f]);
}

/** Aplica un fragmento (hunk) al índice o lo descarta del árbol de trabajo */
export function applyPatch(cwd: string, patch: string, mode: "stage" | "unstage" | "discard") {
  const args = mode === "stage" ? ["apply", "--cached", "--recount", "-"] : mode === "unstage" ? ["apply", "--cached", "-R", "--recount", "-"] : ["apply", "-R", "--recount", "-"];
  return run(cwd, args, patch.endsWith("\n") ? patch : patch + "\n");
}

export async function commit(cwd: string, message: string, amend = false) {
  if (!message.trim() && !amend) throw new Error("Escribe un mensaje de commit");
  const args = ["commit", ...(amend ? ["--amend"] : [])];
  if (message.trim()) args.push("-m", message);
  else args.push("--no-edit");
  return run(cwd, args);
}

export async function branches(cwd: string) {
  const out = await run(cwd, ["branch", "-a", "--format=%(HEAD)|%(refname)|%(upstream:short)"]);
  return out.split("\n").filter(Boolean).map((l) => { const [h, ref, up] = l.split("|"); return { name: ref.replace(/^refs\/(heads|remotes)\//, ""), current: h === "*", upstream: up || "", remote: ref.startsWith("refs/remotes/"), ref }; })
    .filter((b) => b.ref.startsWith("refs/") && !(b.remote && b.name.endsWith("/HEAD"))).map(({ ref: _ref, ...b }) => b);
}
export const checkout = (cwd: string, ref: string) => run(cwd, ["checkout", safeRef(ref)]);
export const createBranch = (cwd: string, name: string) => run(cwd, ["checkout", "-b", safeRef(name)]);

export async function stash(cwd: string, action: string, arg?: string) {
  if (action === "list") return (await run(cwd, ["stash", "list"])).split("\n").filter(Boolean);
  if (action === "push") return run(cwd, ["stash", "push", "-u", ...(arg ? ["-m", arg] : [])]);
  const ref = /^stash@\{\d+\}$/.test(arg ?? "") ? arg! : "stash@{0}";
  if (action === "pop") return run(cwd, ["stash", "pop", ref]);
  if (action === "apply") return run(cwd, ["stash", "apply", ref]);
  if (action === "drop") return run(cwd, ["stash", "drop", ref]);
  throw new Error("Acción de stash desconocida");
}

/** Grafo de commits: una línea por entrada, con el dibujo del grafo y los datos separados */
export async function graph(cwd: string, n = 80) {
  const out = await run(cwd, ["log", "--graph", "--all", "--decorate=short", `-n`, String(Math.min(n, 500)), "--date=short", "--pretty=format:%x1f%h%x1f%d%x1f%s%x1f%an%x1f%ad"]);
  return out.split("\n").map((l) => {
    const i = l.indexOf("\x1f");
    if (i < 0) return { graph: l, hash: "", refs: "", subject: "", author: "", date: "" };
    const [hash, refs, subject, author, date] = l.slice(i + 1).split("\x1f");
    return { graph: l.slice(0, i), hash, refs: refs.trim(), subject, author, date };
  });
}

export async function blame(cwd: string, file: string) {
  const out = await run(cwd, ["blame", "--line-porcelain", "--", safePath(file)]);
  const lines: { line: number; hash: string; author: string; date: string; summary: string; text: string }[] = [];
  let cur: any = null;
  for (const l of out.split("\n")) {
    const m = /^([0-9a-f]{7,64}) \d+ (\d+)/.exec(l);
    if (m && (!cur || cur.text !== undefined)) { cur = { hash: m[1].slice(0, 8), line: +m[2] }; continue; }
    if (!cur) continue;
    if (l.startsWith("author ")) cur.author = l.slice(7);
    else if (l.startsWith("author-time ")) cur.date = new Date(+l.slice(12) * 1000).toISOString().slice(0, 10);
    else if (l.startsWith("summary ")) cur.summary = l.slice(8);
    else if (l.startsWith("\t")) { cur.text = l.slice(1); lines.push(cur); cur = null; }
  }
  return lines;
}

export async function resolveConflict(cwd: string, file: string, side: "ours" | "theirs" | "add") {
  const f = safePath(file);
  if (side !== "add") await run(cwd, ["checkout", `--${side}`, "--", f]);
  return run(cwd, ["add", "--", f]);
}

export const fetchRemote = (cwd: string) => run(cwd, ["fetch", "--prune"]);
export const pull = (cwd: string) => run(cwd, ["pull", "--ff-only"]);
export const push = (cwd: string) => run(cwd, ["push"]);

/** Archivos que difieren entre dos ramas o commits (A frente a B), con su estado (A, M, D, R) */
export async function changedBetween(cwd: string, a: string, b: string) {
  const out = await run(cwd, ["diff", "--no-ext-diff", "--name-status", "-z", "-M", safeRef(a), safeRef(b)]);
  const f = out.split("\0"), res: { status: string; path: string; from?: string }[] = [];
  for (let i = 0; i + 1 < f.length; ) { const st = f[i++][0]; const a1 = f[i++]; const moved = st === "R" || st === "C"; res.push({ status: st, path: moved ? f[i++] : a1, from: moved ? a1 : undefined }); }
  return res;
}
/** Contenido de un archivo en una rama o commit; vacío si allí no existe */
export async function showAt(cwd: string, ref: string, file: string) {
  return run(cwd, ["show", `${safeRef(ref)}:${safePath(file)}`]).catch(() => "");
}
