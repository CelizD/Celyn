import { REMOTE_RE, remoteQuery } from "./sqlremote.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";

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
  return exec("docker", ["logs", "--tail", String(tail), "--timestamps", id]).catch((e) => { throw e; });
};
export const dockerAction = (id: string, action: string) => {
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw new Error("id inválido");
  if (!["start", "stop", "restart"].includes(action)) throw new Error("acción inválida");
  return exec("docker", [action, id]);
};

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
    const stmt = db.prepare(query);
    if (/^\s*(select|pragma|with|explain)/i.test(query)) {
      const rows = stmt.all() as Record<string, unknown>[];
      return { columns: rows.length ? Object.keys(rows[0]) : [], rows: rows.slice(0, 1000), total: rows.length };
    }
    const r = stmt.run();
    return { columns: [], rows: [], total: 0, changes: Number(r.changes) };
  } finally {
    db.close();
  }
}

// ---------- Hooks ----------
export interface Hook { event: string; run?: string; note?: string; notify?: string }
const HOOKS = path.join(KERN_HOME, "hooks.json");
export const HOOKS_FILE = HOOKS;
export async function loadHooks(): Promise<Hook[]> {
  try { return JSON.parse(await fs.readFile(HOOKS, "utf8")); }
  catch {
    const example: Hook[] = [{ event: "agent.done", note: "Agente {name} terminó" }];
    await fs.mkdir(KERN_HOME, { recursive: true });
    await fs.writeFile(HOOKS, JSON.stringify(example, null, 2));
    return example;
  }
}
