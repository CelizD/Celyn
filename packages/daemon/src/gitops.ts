// Operaciones de git para el panel de git: preparar, descartar, confirmar, ramas, stash, grafo, blame y conflictos.
import { spawn } from "node:child_process";

export function run(cwd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error((err || out || `git terminó con código ${code}`).trim()))));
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
  if (!/^[\w][\w./@{}^~-]*$/.test(s) || s.includes("..")) throw new Error("Nombre no válido: " + s);
  return s;
}

export type FileStatus = { x: string; y: string; path: string; status: string; staged: boolean; unstaged: boolean; conflict: boolean };

export async function status(cwd: string) {
  const branch = (await run(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
  const out = await run(cwd, ["status", "--porcelain=v1", "-uall"]);
  const files: FileStatus[] = out.split("\n").filter(Boolean).map((l) => {
    const x = l[0], y = l[1];
    let path = l.slice(3);
    if (path.includes(" -> ")) path = path.split(" -> ")[1];
    const conflict = x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D");
    return { x, y, path, status: l.slice(0, 2), conflict, staged: !conflict && x !== " " && x !== "?", unstaged: !conflict && (y !== " " || x === "?") };
  });
  const log = (await run(cwd, ["log", "--oneline", "-n", "10"]).catch(() => "")).split("\n").filter(Boolean);
  const upstream = (await run(cwd, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]).catch(() => "")).trim().split(/\s+/).map(Number);
  const root = (await run(cwd, ["rev-parse", "--show-toplevel"]).catch(() => cwd)).trim();
  return { root, branch, files, log, behind: upstream[0] || 0, ahead: upstream[1] || 0 };
}

/** Diff de un archivo: sin preparar (worktree) o ya preparado (index) */
export async function fileDiff(cwd: string, file: string, staged: boolean, untracked: boolean) {
  const p = safePath(file);
  if (untracked) return run(cwd, ["diff", "--no-index", "--", process.platform === "win32" ? "NUL" : "/dev/null", p]).catch((e: Error) => e.message.startsWith("diff") ? e.message : e.message);
  return run(cwd, ["diff", ...(staged ? ["--cached"] : []), "--", p]);
}

export const stage = (cwd: string, paths: string[]) => run(cwd, ["add", "--", ...paths.map(safePath)]);
export const unstage = (cwd: string, paths: string[]) =>
  run(cwd, ["reset", "-q", "HEAD", "--", ...paths.map(safePath)]).catch(() => run(cwd, ["rm", "--cached", "-r", "-q", "--", ...paths.map(safePath)]));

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
  const out = await run(cwd, ["branch", "-a", "--format=%(HEAD)|%(refname:short)|%(upstream:short)"]);
  return out.split("\n").filter(Boolean).map((l) => { const [h, name, up] = l.split("|"); return { name, current: h === "*", upstream: up || "", remote: name.startsWith("origin/") }; })
    .filter((b) => !b.name.endsWith("/HEAD") && !b.name.startsWith("("));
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
  const out = await run(cwd, ["diff", "--name-status", "-M", safeRef(a), safeRef(b)]);
  return out.split("\n").filter(Boolean).map((l) => { const p = l.split("\t"); return { status: p[0][0], path: p[p.length - 1], from: p.length > 2 ? p[1] : undefined }; });
}
/** Contenido de un archivo en una rama o commit; vacío si allí no existe */
export async function showAt(cwd: string, ref: string, file: string) {
  return run(cwd, ["show", `${safeRef(ref)}:${safePath(file)}`]).catch(() => "");
}
