import { resolveHome } from "./env.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atomicPrivateWrite } from "./atomic.js";

export const KERN_HOME = resolveHome();
const dir = () => path.join(KERN_HOME, "layouts");
const legacy = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, "_") || "default";
/** Nombre de archivo sin ambigüedad: «diseño» y «dise_o» son distintos. Lo que no sea seguro va en %XX (bytes UTF-8) */
const fileName = (n: string) => {
  const s = n.normalize("NFC").replace(/[^a-zA-Z0-9_-]+/g, (c) => [...Buffer.from(c)].map((b) => "%" + b.toString(16).toUpperCase().padStart(2, "0")).join("")) || "default";
  if (s.length > 200) throw new Error("El nombre del layout es demasiado largo");
  return s;
};
/** Nombre del layout a partir de su archivo */
export const layoutName = (file: string) => { const n = file.replace(/\.json$/, ""); try { return decodeURIComponent(n); } catch { return n; } };
const readRaw = (n: string) => fs.readFile(path.join(dir(), n + ".json"), "utf8");
const missing = (e: any) => { if (e?.code === "ENOENT") return null; throw new Error("Layout no disponible"); };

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
    await atomicPrivateWrite(path.join(dir(), fileName(name) + ".json"), JSON.stringify(protectedLayout.data, null, 2));
  });
}
export async function loadLayout(name: string): Promise<unknown | null> { return layoutOp(() => loadLayoutInternal(name)); }
async function loadLayoutInternal(name: string): Promise<unknown | null> {
  // versiones anteriores guardaban «diseño» como «dise_o»: si aún no tiene archivo propio se lee ese (y al guardar pasa a tener el suyo)
  let id = fileName(name);
  let raw = await readRaw(id).catch(missing);
  if (raw === null && id !== legacy(name)) { id = legacy(name); raw = await readRaw(id).catch(missing); }
  if (raw === null) return null;
  const file = path.join(dir(), id + ".json");
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new Error("Layout no disponible"); }
  const result = await protectSqlLayout(data);
  if (result.changed) await atomicPrivateWrite(file, JSON.stringify(result.data, null, 2));
  return result.data;
}

export async function listLayouts(): Promise<string[]> {
  try {
    return (await fs.readdir(dir())).filter((f) => f.endsWith(".json")).map(layoutName);
  } catch {
    return [];
  }
}
