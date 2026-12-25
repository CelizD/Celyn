import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { atomicPrivateWrite, locked, preserveCorrupt } from "./atomic.js";

export interface Settings { historyRecord: boolean; historyRedact: boolean; historyDays: number }
const FILE = path.join(KERN_HOME, "settings.json");
const DEFAULTS: Settings = { historyRecord: true, historyRedact: true, historyDays: 30 };

/** Lectura síncrona: se consulta al crear cada terminal */
export function getSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(FILE, "utf8")) }; } catch { return { ...DEFAULTS }; }
}
export const updateSettings = (patch: Partial<Settings>): Promise<Settings> => locked(FILE, async () => {
  const cur = getSettings();
  const next: Settings = {
    historyRecord: patch.historyRecord ?? cur.historyRecord,
    historyRedact: patch.historyRedact ?? cur.historyRedact,
    historyDays: Math.min(Math.max(Math.round(Number(patch.historyDays ?? cur.historyDays)) || 0, 0), 3650),
  };
  await preserveCorrupt(FILE);
  await atomicPrivateWrite(FILE, JSON.stringify(next, null, 2));
  return next;
});
