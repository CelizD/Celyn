import { REMOTE_RE, remoteQuery } from "./sqlremote.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { atomicPrivateWrite } from "./atomic.js";

const exec = (cmd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 20_000_000, timeout: 15000 }, (err, out, errout) => (err ? reject(new Error(errout.trim() || err.message)) : resolve(out))),
  );

// ---------- HTTP client ----------
export async function httpRequest(o: { method?: string; url: string; headers?: Record<string, string>; body?: string }) {
  const t0 = Date.now();
  const method = (o.method ?? "GET").toUpperCase();
  const res = await fetch(o.url, { method, headers: o.headers, body: method === "GET" || method === "HEAD" ? undefined : o.body, signal: AbortSignal.timeout(20000) });
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let text = "", bytes = 0, truncated = false;
  if (reader) try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = 1_000_000 - bytes;
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      bytes += Math.min(value.length, remaining);
      if (value.length > remaining) { truncated = true; await reader.cancel(); break; }
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  return { status: res.status, statusText: res.statusText, ms: Date.now() - t0, headers, body: text.slice(0, 1_000_000), truncated };
}

// ---------- Docker ----------
export async function dockerPs() {
  const out = await exec("docker", ["ps", "-a", "--format", "{{json .}}"]);
  return out.split("\n").filter(Boolean).map((l) => {
    const j = JSON.parse(l);
    return { id: j.ID, name: j.Names, image: j.Image, status: j.Status, state: j.State, ports: j.Ports };
  });
}
export const dockerLogs = (id: string, tail = 200) => {
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw new Error("id inválido");
  // los contenedores escriben en stdout y en stderr: se juntan los dos, ordenados por la marca de tiempo
  return new Promise<string>((resolve, reject) =>
    execFile("docker", ["logs", "--tail", String(tail), "--timestamps", id], { maxBuffer: 20_000_000, timeout: 15000 }, (err, out, errout) => {
      if (err) return reject(new Error(errout.trim() || err.message));
      const ls = [out, errout].flatMap((t) => t.split("\n")).filter(Boolean);
      const at = (l: string) => l.slice(0, l.indexOf(" "));
      resolve(errout ? ls.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0)).slice(-tail).join("\n") + "\n" : out);
    }));
};
export const dockerAction = (id: string, action: string) => {
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw new Error("id inválido");
  if (!["start", "stop", "restart"].includes(action)) throw new Error("acción inválida");
  return exec("docker", [action, id]);
};

/** Quita comentarios y separadores del principio */
const stripSql = (s: string) => s.replace(/^(?:[\s;]+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?(?:\*\/|$))+/, "");
const sqlValue = (v: unknown) => (typeof v === "bigint" ? (Number.isSafeInteger(Number(v)) ? Number(v) : v.toString()) : v instanceof Uint8Array ? "0x" + Buffer.from(v).toString("hex").slice(0, 64) : v);

// ---------- SQL (SQLite via node:sqlite; Postgres y MySQL por URL) ----------
export async function sqlQuery(dbPath: string, query: string) {
  if (REMOTE_RE.test(dbPath.trim())) return remoteQuery(dbPath.trim(), query);
  let sqlite: any;
  try {
    sqlite = await import("node:sqlite");
  } catch {
    throw new Error("Este Node no incluye node:sqlite (requiere Node 22.5 o superior)");
  }
  const file = path.resolve(dbPath.startsWith("~") ? path.join(os.homedir(), dbPath.slice(1)) : dbPath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const db = new sqlite.DatabaseSync(file);
  try {
    let rest = String(query ?? "").trim(), changes = 0;
    let result: { columns: string[]; rows: Record<string, unknown>[]; total: number; changes?: number } | null = null;
    if (!stripSql(rest)) throw new Error("Escribe una consulta");
    // prepare() solo compila la primera sentencia e ignora el resto en silencio: se ejecutan todas y se muestra la última
    while (stripSql(rest)) {
      const stmt = db.prepare(rest);
      stmt.setReadBigInts?.(true); // sin esto, un entero de más de 2^53 da error
      const cols: string[] | null = stmt.columns ? stmt.columns().map((c: any) => c.name) : null;
      if (cols ? cols.length : /^(select|pragma|with|explain|values)\b|\breturning\b/i.test(stripSql(rest))) {
        const rows = (stmt.all() as Record<string, unknown>[]);
        result = { columns: cols ?? Object.keys(rows[0] ?? {}), rows: rows.slice(0, 1000).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, sqlValue(v)]))), total: rows.length };
      } else { changes += Number(stmt.run().changes); result = null; }
      const done = String(stmt.sourceSQL ?? rest).length;
      rest = rest.slice(done || rest.length);
    }
    return result ?? { columns: [], rows: [], total: 0, changes };
  } finally {
    db.close();
  }
}

// ---------- Hooks ----------
export interface Hook { event: string; run?: string; note?: string; notify?: string }
const HOOKS = path.join(KERN_HOME, "hooks.json");
export const HOOKS_FILE = HOOKS;
export async function loadHooks(): Promise<Hook[]> {
  let raw: string;
  try { raw = await fs.readFile(HOOKS, "utf8"); }
  catch (e: any) {
    if (e?.code !== "ENOENT") return [];
    const example: Hook[] = [{ event: "agent.done", note: "Agente {name} terminó" }];
    await atomicPrivateWrite(HOOKS, JSON.stringify(example, null, 2));
    return example;
  }
  // un JSON a medio editar no se toca: se ignora hasta que vuelva a ser válido
  try { const j = JSON.parse(raw); return Array.isArray(j) ? j.filter((h) => h && typeof h === "object" && typeof h.event === "string") : []; } catch { return []; }
}
