import { envv } from "./env.js";
import type { IncomingMessage } from "node:http";

function bounded(name: string, fallback: number, ceiling: number): number {
  const n = Number(envv(name.replace(/^KERN_/, "")));
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, ceiling) : fallback;
}
export const limits = {
  body: bounded("KERN_MAX_BODY_BYTES", 2 * 1024 * 1024, 8 * 1024 * 1024),
  frame: bounded("KERN_MAX_WS_BYTES", 256 * 1024, 1024 * 1024),
  terminals: bounded("KERN_MAX_TERMINALS", 128, 128),
  sockets: bounded("KERN_MAX_WS_CLIENTS", 64, 64),
  requests: bounded("KERN_MAX_HTTP_ACTIVE", 32, 64),
  httpRate: bounded("KERN_HTTP_RATE", 120, 300),
  wsRate: bounded("KERN_WS_RATE", 100, 300),
};
export class InputError extends Error {
  constructor(public status: number, message = "Solicitud inválida") { super(message); }
}
export class RateLimit {
  private tokens: number;
  private last = Date.now();
  constructor(private rate: number, private burst = rate * 2) { this.tokens = burst; }
  take(now = Date.now()) {
    this.tokens = Math.min(this.burst, this.tokens + Math.max(0, now - this.last) * this.rate / 1000);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
}
export function parseJson(text: string): unknown {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new InputError(400); }
  return validateStructure(value);
}
export function validateStructure(value: unknown): unknown {
  const pending: [unknown, number][] = [[value, 0]];
  let nodes = 0;
  while (pending.length) {
    const [v, depth] = pending.pop()!;
    if (++nodes > 25000 || depth > 32) throw new InputError(400);
    if (v && typeof v === "object") {
      for (const [key, child] of Object.entries(v)) {
        if (["__proto__", "constructor", "prototype"].includes(key)) throw new InputError(400);
        pending.push([child, depth + 1]);
        if (pending.length + nodes > 25000) throw new InputError(400);
      }
    }
  }
  return value;
}
export async function readJson(req: IncomingMessage, max = limits.body): Promise<unknown> {
  if (Number(req.headers["content-length"]) > max) { req.resume(); throw new InputError(413, "Cuerpo demasiado grande"); }
  return new Promise((resolve, reject) => {
    let size = 0, done = false;
    const chunks: Buffer[] = [];
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.off("data", onData);
      if (err) { chunks.length = 0; req.resume(); reject(err); }
      else { try { resolve(size ? parseJson(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))) : {}); } catch { reject(new InputError(400)); } }
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) return finish(new InputError(413, "Cuerpo demasiado grande"));
      chunks.push(chunk);
    };
    const timer = setTimeout(() => finish(new InputError(408, "Tiempo de solicitud agotado")), 15000);
    req.on("data", onData);
    req.once("end", () => finish());
    req.once("error", () => finish(new InputError(400)));
    req.once("aborted", () => finish(new InputError(400)));
  });
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const id = (v: unknown): v is string => str(v, 128) && /^[A-Za-z0-9_.:-]+$/.test(v) && !v.includes("..");
const dim = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 500;
export type TerminalMessage =
  | { type: "create"; id: string; cols: number; rows: number; cwd?: string; envFile?: string }
  | { type: "resize"; id: string; cols: number; rows: number }
  | { type: "input"; id: string; data: string }
  | { type: "kill"; id: string };
export function terminalMessage(text: string): TerminalMessage {
  const v = parseJson(text);
  if (!record(v) || !id(v.id)) throw new InputError(400);
  const { type, id: key } = v;
  if (type === "kill") return { type, id: key };
  if (type === "input" && str(v.data, 128 * 1024)) return { type, id: key, data: v.data };
  if ((type === "create" || type === "resize") && dim(v.cols) && dim(v.rows)) {
    if (type === "resize") return { type, id: key, cols: v.cols, rows: v.rows };
    if ((v.cwd === undefined || str(v.cwd, 4096)) && (v.envFile === undefined || str(v.envFile, 4096)))
      return { type, id: key, cols: v.cols, rows: v.rows, cwd: v.cwd, envFile: v.envFile };
  }
  throw new InputError(400);
}
const bool = (v: unknown) => typeof v === "boolean";
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const short = (v: unknown) => str(v, 4096);
const long = (v: unknown) => str(v, 256 * 1024);
const strings = (v: unknown) => Array.isArray(v) && v.length <= 500 && v.every(short);
const enumOf = (...values: string[]) => (v: unknown) => typeof v === "string" && values.includes(v);
const objectList = (v: unknown) => Array.isArray(v) && v.length <= 500 && v.every(record);
export function validateHttp(path: string, data: unknown) {
  if (path === "/api/hooks" && Array.isArray(data)) {
    if (!objectList(data) || data.some(h => !short(h.event) || ["run", "note", "notify"].some(k => k in h && !long(h[k])))) throw new InputError(400);
    return;
  }
  if (!record(data)) throw new InputError(400);
  const fields: Record<string, Record<string, (v: unknown) => boolean>> = {
    "/api/secrets": { key: v => str(v, 128), value: v => str(v, 128 * 1024) },
    "/api/sql": { db: v => str(v, 8192), query: v => str(v, 256 * 1024) },
    "/api/http": { url: v => str(v, 8192), method: v => str(v, 16), headers: v => record(v) && Object.values(v).every(short), body: long },
    "/api/agents": { id, repo: short, name: short, role: short, command: long, prompt: long },
    "/api/agents/chain": { links: v => Array.isArray(v) && v.length <= 500 && v.every(l => Array.isArray(l) && l.length === 2 && l.every(id)) },
    "/api/settings": { historyRecord: bool, historyRedact: bool, historyDays: v => num(v) && Number(v) >= 0 && Number(v) <= 3650 },
    "/api/tasks": { tasks: objectList },
    "/api/time": { dir: short, secs: v => num(v) && Number(v) >= 0 },
    "/api/search": { cwd: short, q: short, regex: bool, caseSensitive: bool, include: short, max: num },
    "/api/replace": { cwd: short, q: short, replace: long, regex: bool, caseSensitive: bool, files: strings },
    "/api/debug/start": { id, cwd: short, script: short, args: strings, breakpoints: objectList },
    "/api/debug/cmd": { id, action: short, file: short, lines: v => Array.isArray(v) && v.length <= 500 && v.every(num), expr: long, frame: num },
    "/api/tests": { cwd: short, coverage: bool, only: strings },
    "/api/problems": { cwd: short }, "/api/audit-deps": { cwd: short },
    "/api/format": { path: short }, "/api/notify": { text: long },
    "/api/license": { key: short }, "/api/backups/restore": { name: short },
    "/api/history/clear": { id },
    "/api/oauth/start": { provider: enumOf("github", "gitlab") }, "/api/oauth/poll": { id: short },
    "/api/docker/action": { id, action: enumOf("start", "stop", "restart") },
    "/api/layout-code": { name: short, format: enumOf("json", "yaml"), text: long, apply: bool },
    "/api/review/comment": { provider: short, repo: short, number: num, body: long, path: short, line: num, sha: short, baseSha: short, startSha: short },
    "/api/review/submit": { provider: short, repo: short, number: num, body: long, event: short },
    "/api/file": { content: v => str(v, limits.body) },
    "/api/run": { command: v => str(v, 32768), cwd: v => str(v, 4096), timeout: v => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 600000 },
    "/api/remote": { action: short, id: short, relay: short },
    "/api/share": { id, minutes: v => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1440 },
  };
  const schema = fields[path] ?? (path.startsWith("/api/git/") ? { cwd: short, paths: strings, path: short, patch: long, mode: short, branch: short, name: short, message: long, amend: bool, untracked: bool, action: short, arg: short, side: short } : undefined);
  if (schema) for (const [key, test] of Object.entries(schema)) if (key in data && !test(data[key])) throw new InputError(400);
}
