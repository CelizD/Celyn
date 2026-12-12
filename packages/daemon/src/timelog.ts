import { atomicPrivateWrite } from "./atomic.js";
// Registro de tiempo por proyecto: segundos por día, en ~/.kern/time.json
import fs from "node:fs/promises";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";

type Log = Record<string, Record<string, number>>;
const FILE = () => path.join(KERN_HOME, "time.json");
const readAll = async (): Promise<Log> => JSON.parse(await fs.readFile(FILE(), "utf8").catch(e => { if (e.code === "ENOENT") return "{}"; throw e; }));
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Suma segundos a un proyecto en un día (por defecto hoy); un solo aporte no pasa de 12 h */
export async function addTime(dir: string, secs: number, day = dayKey()) {
  const s = Math.max(0, Math.min(Math.round(Number(secs) || 0), 12 * 3600));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("fecha inválida");
  const all = await readAll();
  all[dir] ??= {};
  all[dir][day] = (all[dir][day] ?? 0) + s;
  await fs.mkdir(KERN_HOME, { recursive: true });
  await atomicPrivateWrite(FILE(), JSON.stringify(all, null, 2));
  return all[dir][day];
}

/** Los últimos `days` días (el más antiguo primero) con sus segundos, y el total */
export async function report(dir: string, days = 7, today = new Date()) {
  const log = (await readAll())[dir] ?? {};
  const out: { day: string; secs: number }[] = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(today); d.setDate(d.getDate() - i); const k = dayKey(d); out.push({ day: k, secs: log[k] ?? 0 }); }
  return { days: out, total: out.reduce((a, b) => a + b.secs, 0) };
}
