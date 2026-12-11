import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atomicPrivateWrite } from "./atomic.js";

export const KERN_HOME = process.env.KERN_HOME ?? path.join(os.homedir(), ".kern");
const dir = () => path.join(KERN_HOME, "layouts");
const safe = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, "_") || "default";

const sqlUrl = /^(postgres(ql)?|mysql|mariadb):\/\//i;
/** Preserve legacy URLs as encrypted aliases before any layout is returned or persisted. */
export async function protectSqlLayout(data: unknown): Promise<{ data: unknown; changed: boolean }> {
  const panels = (data as any)?.panels;
  if (!Array.isArray(panels)) return { data, changed: false };
  const targets = panels.filter(p => p?.type === "sql" && typeof p.props?.db === "string" && sqlUrl.test(p.props.db.trim()));
  if (!targets.length) return { data, changed: false };
  const { migrateSqlUrls } = await import("./integrations.js");
  const aliases = await migrateSqlUrls(targets.map(p => p.props.db.trim()));
  for (let i = 0; i < targets.length; i++) targets[i].props.db = aliases[i];
  return { data, changed: true };
}
let layoutQueue: Promise<unknown> = Promise.resolve();
function layoutOp<T>(op: () => Promise<T>): Promise<T> {
  const result = layoutQueue.then(op, op); layoutQueue = result.catch(() => {}); return result;
}
export async function saveLayout(name: string, data: unknown) {
  return layoutOp(async () => {
    await loadLayoutInternal(name); // migrate existing credentials or refuse overwrite while locked
    const protectedLayout = await protectSqlLayout(data);
    await atomicPrivateWrite(path.join(dir(), safe(name) + ".json"), JSON.stringify(protectedLayout.data, null, 2));
  });
}
export async function loadLayout(name: string): Promise<unknown | null> { return layoutOp(() => loadLayoutInternal(name)); }
async function loadLayoutInternal(name: string): Promise<unknown | null> {
  const file = path.join(dir(), safe(name) + ".json");
  let data: unknown;
  try { data = JSON.parse(await fs.readFile(file, "utf8")); } catch (e: any) { if (e?.code === "ENOENT") return null; throw new Error("Layout no disponible"); }
  const result = await protectSqlLayout(data);
  if (result.changed) await atomicPrivateWrite(file, JSON.stringify(result.data, null, 2));
  return result.data;
}

export async function listLayouts(): Promise<string[]> {
  try {
    return (await fs.readdir(dir())).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  } catch {
    return [];
  }
}
