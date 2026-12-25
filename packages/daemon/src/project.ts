import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const HIDDEN = new Set([".git", "node_modules", ".DS_Store"]);
export const expand = (p: string) => path.resolve(p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

export async function listDir(p: string) {
  const dir = expand(p || "~");
  const ents = await fs.readdir(dir, { withFileTypes: true });
  const entries = ents.filter((e) => !HIDDEN.has(e.name)).map((e) => ({ name: e.name, path: path.join(dir, e.name), dir: e.isDirectory() }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return { path: dir, parent: path.dirname(dir), entries: entries.slice(0, 500), truncated: entries.length > 500 };
}

export interface Check { name: string; command: string }

/** Sugiere comprobaciones según los archivos del proyecto */
export async function detectChecks(cwd: string): Promise<Check[]> {
  const dir = expand(cwd || "~");
  const has = (f: string) => fs.access(path.join(dir, f)).then(() => true, () => false);
  const out: Check[] = [];
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8"));
    for (const s of ["test", "lint", "typecheck", "check", "build"]) if (pkg.scripts?.[s]) out.push({ name: s, command: s === "test" ? "npm test" : `npm run ${s}` });
  } catch {}
  if ((await has("pyproject.toml")) || (await has("pytest.ini"))) out.push({ name: "pytest", command: "python -m pytest -q" });
  if (await has("Cargo.toml")) out.push({ name: "cargo test", command: "cargo test" }, { name: "clippy", command: "cargo clippy" });
  if (await has("go.mod")) out.push({ name: "go test", command: "go test ./..." });
  return out;
}

/** `output` mezcla stdout y stderr (para enseñarlo); `stdout` va aparte (para interpretarlo) */
export interface RunResult { code: number | null; output: string; stdout: string; ms: number; timedOut: boolean }

export function runCheck(cwd: string, command: string, timeoutMs = 120_000, max = 8000): Promise<RunResult> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const win = process.platform === "win32";
    const p = spawn(command, { stdio: ["ignore", "pipe", "pipe"], cwd: expand(cwd || "~"), shell: true, detached: !win, env: { ...process.env, CI: "1", FORCE_COLOR: "0" } });
    p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8");
    let out = "", stdout = "";
    let timedOut = false;
    let done = false;
    const finish = (code: number | null) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, output: out.slice(-max), stdout: stdout.slice(-max), ms: Date.now() - t0, timedOut }); };
    const tail = (s: string) => (s.length > 2 * max ? s.slice(-max) : s); // se conserva el final sin recortar en cada trozo
    const add = (d: string) => { out = tail(out + d); };
    p.stdout.on("data", (d: string) => { add(d); stdout = tail(stdout + d); });
    p.stderr.on("data", add);
    const killTree = () => {
      try {
        if (win && p.pid) spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"]);
        else if (p.pid) process.kill(-p.pid, "SIGKILL");
      } catch { try { p.kill(); } catch {} }
    };
    const timer = setTimeout(() => { timedOut = true; killTree(); finish(null); }, timeoutMs);
    p.on("error", (e) => { out += String(e.message); finish(null); });
    p.on("close", (code) => finish(code));
  });
}

/** Lee un archivo .env (clave=valor, comentarios #, comillas, export) y devuelve las variables */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of text.replace(/\r\n?/g, "\n").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(l);
    if (!m) continue;
    let v = m[2].trim();
    const q = /^(["'])(.*)\1\s*(?:#.*)?$/.exec(v);
    if (q) v = q[1] === '"' ? q[2].replace(/\\n/g, "\n").replace(/\\"/g, '"') : q[2];
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/** Variables de un .env del proyecto (ruta relativa a la carpeta de la terminal o absoluta); si no existe, no hay variables */
export async function readEnvFile(cwd: string | undefined, file: string): Promise<Record<string, string>> {
  const f = path.isAbsolute(expand(file)) && (file.startsWith("/") || file.startsWith("~") || /^[a-zA-Z]:/.test(file)) ? expand(file) : path.join(expand(cwd || "~"), file);
  try {
    const handle = await fs.open(f, "r");
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || stats.size > 128 * 1024) return {};
      const buf = Buffer.alloc(128 * 1024 + 1);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      if (bytesRead > 128 * 1024) return {};
      return parseDotenv(buf.subarray(0, bytesRead).toString("utf8"));
    } finally { await handle.close(); }
  } catch { return {}; }
}
