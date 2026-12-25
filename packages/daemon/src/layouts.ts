import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { locked, readJson, writeAtomic } from "./store.js";

export const KERN_HOME = process.env.KERN_HOME ?? path.join(os.homedir(), ".kern");
const dir = () => path.join(KERN_HOME, "layouts");
const safe = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, "_") || "default";

export async function saveLayout(name: string, data: unknown) {
  const file = path.join(dir(), safe(name) + ".json");
  await locked(file, () => writeAtomic(file, JSON.stringify(data, null, 2)));
}

export async function loadLayout(name: string): Promise<unknown | null> {
  return readJson<unknown | null>(path.join(dir(), safe(name) + ".json"), null); // dañado = error: darlo por inexistente haría que se guardara uno vacío encima
}

export async function listLayouts(): Promise<string[]> {
  try {
    return (await fs.readdir(dir())).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  } catch {
    return [];
  }
}
