import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const KERN_HOME = process.env.KERN_HOME ?? path.join(os.homedir(), ".kern");
const dir = () => path.join(KERN_HOME, "layouts");
const safe = (n: string) => n.replace(/[^a-zA-Z0-9_-]/g, "_") || "default";

export async function saveLayout(name: string, data: unknown) {
  await fs.mkdir(dir(), { recursive: true });
  await fs.writeFile(path.join(dir(), safe(name) + ".json"), JSON.stringify(data, null, 2));
}

export async function loadLayout(name: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir(), safe(name) + ".json"), "utf8"));
  } catch {
    return null;
  }
}

export async function listLayouts(): Promise<string[]> {
  try {
    return (await fs.readdir(dir())).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  } catch {
    return [];
  }
}
