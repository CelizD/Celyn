import { envv } from "./env.js";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { GIT_BASE, parseStatus, safePath } from "./gitops.js";
import { atomicPrivateWrite, locked } from "./atomic.js";
import type { PtyManager } from "./pty.js";

export type AgentStatus = "working" | "waiting" | "idle" | "done";

export interface AgentInfo {
  id: string;
  name: string;
  role: string;
  repo: string;
  worktree: string;
  branch: string;
  command: string;
  prompt: string;
  createdAt: number;
}

export const ROLES: Record<string, string> = {
  implementacion: "Eres un agente de implementación. Implementa la tarea con cambios mínimos y claros.",
  tests: "Eres un agente de tests. Escribe y ejecuta tests para la tarea; no cambies código de producción salvo para arreglar bugs que los tests revelen.",
  seguridad: "Eres un agente de seguridad. Revisa el código en busca de vulnerabilidades y corrige las que encuentres.",
  documentacion: "Eres un agente de documentación. Actualiza README y comentarios para reflejar el código actual.",
  libre: "",
};

export const MEMORY_FILE = path.join(KERN_HOME, "memory.md");
const REGISTRY = path.join(KERN_HOME, "agents.json");
export const REPLAYS = path.join(KERN_HOME, "replays");

/**
 * Abre el archivo de grabación de un agente. La carpeta se crea ANTES de abrir el archivo (antes se creaba sin esperar y,
 * con la carpeta inexistente, el `ENOENT` del flujo no tenía manejador y tumbaba el daemon entero) y un error del flujo
 * solo pierde la grabación: nunca debe terminar el proceso.
 */
export function openReplay(id: string, dir = REPLAYS): WriteStream {
  try { mkdirSync(dir, { recursive: true }); } catch { /* el error del flujo lo recoge */ }
  const rec = createWriteStream(path.join(dir, id + ".jsonl"), { flags: "a" });
  rec.on("error", (e) => console.error("[agents] no se pudo grabar el replay:", String((e as Error).message).slice(0, 120)));
  return rec;
}

/** Shell + args to run an agent command. On Windows uses PowerShell and maps $KERN_X -> $env:KERN_X. */
export function shellFor(command: string, platform = process.platform): { shell: string; args: string[] } {
  if (platform === "win32") {
    const cmd = command.replace(/\$(?!env:)(KERN_[A-Z_]+)/g, "$$env:$1");
    return { shell: "powershell.exe", args: ["-NoProfile", "-Command", cmd] };
  }
  return { shell: "bash", args: ["-lc", command] };
}

export function run(cwd: string, cmd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd });
    p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8");
    p.stdin.on("error", () => {}); // el proceso puede terminar sin leer la entrada
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || `${cmd} exited ${code}`))));
    if (input !== undefined) p.stdin.end(input);
    else p.stdin.end();
  });
}
const git = (cwd: string, args: string[], input?: string) => run(cwd, "git", [...GIT_BASE, ...args], input);

const WAIT_RE = /\[y\/n\]|\(y\/n\)|\(y\/N\)|\(Y\/n\)|do you want|proceed\?|approve|continue\?|esperando/i;

interface Live { lastOutput: number; tail: string; exited: boolean }

export class AgentManager {
  agents = new Map<string, AgentInfo>();
  live = new Map<string, Live>();
  constructor(private ptys: PtyManager) {}

  async load() {
    try {
      const list: AgentInfo[] = JSON.parse(await fs.readFile(REGISTRY, "utf8"));
      if (Array.isArray(list)) list.filter((a) => a && typeof a.id === "string").forEach((a) => this.agents.set(a.id, a));
    } catch {}
  }
  private async save() {
    await locked(REGISTRY, () => atomicPrivateWrite(REGISTRY, JSON.stringify([...this.agents.values()], null, 2)));
  }

  async create(o: { id: string; name?: string; role?: string; repo: string; command?: string; prompt?: string }) {
    if (!/^[\w-]{1,64}$/.test(String(o.id ?? ""))) throw new Error("id de agente no válido"); // forma parte de rutas y del nombre de la rama
    if (this.agents.has(o.id)) throw new Error("Ya existe un agente con ese id");
    if (typeof o.repo !== "string" || !o.repo) throw new Error("Indica la carpeta del repositorio");
    const repo = path.resolve(o.repo.startsWith("~") ? path.join(os.homedir(), o.repo.slice(1)) : o.repo);
    const top = (await git(repo, ["rev-parse", "--show-toplevel"]).catch(() => { throw new Error("No es un repositorio git: " + repo); })).trim();
    await git(top, ["rev-parse", "HEAD"]).catch(() => { throw new Error("El repositorio no tiene commits todavía"); });
    const role = o.role && Object.hasOwn(ROLES, o.role) ? o.role : "libre";
    const branch = `kern/${o.id}`;
    const worktree = path.join(KERN_HOME, "worktrees", o.id);
    await fs.mkdir(path.dirname(worktree), { recursive: true });
    await git(top, ["worktree", "add", "-b", branch, worktree]);
    await fs.mkdir(KERN_HOME, { recursive: true });
    await fs.writeFile(MEMORY_FILE, "# Memoria compartida de agentes\n\n", { flag: "wx" }).catch(() => {}); // solo si no existe: otro agente puede estar escribiendo en ella

    const prompt = [ROLES[role], o.prompt, `Memoria compartida (lee y escribe aquí para coordinarte con otros agentes): ${MEMORY_FILE}`].filter(Boolean).join("\n\n");
    const command = o.command || envv("AGENT_CMD") || 'claude "$KERN_PROMPT"';
    const info: AgentInfo = { id: o.id, name: o.name || `${role}-${o.id.slice(0, 4)}`, role, repo: top, worktree, branch, command, prompt, createdAt: Date.now() };
    this.agents.set(o.id, info);
    await this.save();
    this.start(info);
    return info;
  }

  start(info: AgentInfo) {
    const { shell, args } = shellFor(info.command);
    const s = this.ptys.create(info.id, 120, 30, info.worktree, shell, args, { KERN_PROMPT: info.prompt, KERN_MEMORY: MEMORY_FILE, KERN_AGENT_ID: info.id });
    const live: Live = { lastOutput: Date.now(), tail: "", exited: false };
    this.live.set(info.id, live);
    // grabación para replay: una línea JSON por evento {t: ms desde el inicio, d: datos}
    const rec = openReplay(info.id);
    const t0 = Date.now();
    s.listeners.add((ev) => {
      if (ev.type === "output") {
        live.lastOutput = Date.now(); live.tail = (live.tail + ev.data).slice(-400);
        rec.write(JSON.stringify({ t: Date.now() - t0, d: ev.data }) + "\n");
      } else if (ev.type === "exit") { live.exited = true; rec.end(); }
    });
  }

  status(id: string): AgentStatus {
    const l = this.live.get(id);
    if (!l || l.exited || !this.ptys.get(id)) return "done";
    const idle = Date.now() - l.lastOutput;
    if (idle < 3000) return "working";
    const plain = l.tail.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    return WAIT_RE.test(plain) ? "waiting" : "idle";
  }

  list() {
    return [...this.agents.values()].map((a) => ({ ...a, status: this.status(a.id) }));
  }

  get(id: string) {
    const a = this.agents.get(id);
    if (!a) throw new Error("agente desconocido");
    return a;
  }

  /** Resumen para pasar a otro agente: cola de la salida y archivos cambiados en el worktree */
  async summary(id: string) {
    const a = this.get(id);
    let out = "";
    try { out = (await fs.readFile(path.join(REPLAYS, id + ".jsonl"), "utf8")).split("\n").filter(Boolean).slice(-200).map((l) => { try { return JSON.parse(l).d as string; } catch { return ""; } }).join(""); } catch {}
    const plain = out.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r/g, "").replace(/[\x00-\x08\x0b-\x1f]/g, "").trim();
    const files = parseStatus(await git(a.worktree, ["status", "--porcelain=v1", "-z"]).catch(() => "")).map((f) => f.path).slice(0, 30);
    return { name: a.name, branch: a.branch, worktree: a.worktree, tail: plain.slice(-1500), files };
  }

  async diff(id: string) {
    const a = this.get(id);
    await git(a.worktree, ["add", "-N", "."]).catch(() => {});
    return git(a.worktree, ["diff", "--no-ext-diff"]);
  }

  async hunk(id: string, action: "approve" | "reject", patch: string, file: string, isNew: boolean) {
    const a = this.get(id);
    if (isNew) {
      file = safePath(file); // nunca fuera del worktree
      if (action === "approve") await git(a.worktree, ["--literal-pathspecs", "add", "--", file]);
      else {
        await git(a.worktree, ["--literal-pathspecs", "rm", "-f", "--cached", "--", file]).catch(() => {});
        await fs.rm(path.join(a.worktree, file), { force: true });
      }
      return;
    }
    if (action === "approve") await git(a.worktree, ["apply", "--cached", "--recount"], patch);
    else await git(a.worktree, ["apply", "-R", "--recount"], patch);
  }

  async commit(id: string, message: string) {
    const a = this.get(id);
    return git(a.worktree, ["commit", "-m", message || `kern: ${a.name}`]);
  }

  async replay(id: string) {
    this.get(id);
    try {
      const raw = await fs.readFile(path.join(REPLAYS, id + ".jsonl"), "utf8");
      return raw.split("\n").filter(Boolean).slice(-20000).flatMap((l) => { try { return [JSON.parse(l) as { t: number; d: string }]; } catch { return []; } });
    } catch { return []; }
  }

  async remove(id: string) {
    const a = this.get(id);
    this.ptys.kill(id);
    await git(a.repo, ["worktree", "remove", "--force", a.worktree]).catch(() => {});
    this.agents.delete(id);
    this.live.delete(id);
    await this.save();
  }
}
