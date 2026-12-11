import { atomicPrivateWrite } from "./atomic.js";
// Tareas y notas por proyecto: viven en ~/.kern/tasks.json, una lista por carpeta de proyecto.
import fs from "node:fs/promises";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";

export interface Task { id: string; text: string; done: boolean; src?: string; created: number }
const FILE = () => path.join(KERN_HOME, "tasks.json");
const MAX = 500;

export function cleanTasks(raw: unknown): Task[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Task[] = [];
  for (const t of raw.slice(0, MAX)) {
    const text = String(t?.text ?? "").slice(0, 500).trim();
    const id = String(t?.id ?? "").slice(0, 40);
    if (!text || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, text, done: !!t.done, ...(t.src ? { src: String(t.src).slice(0, 300) } : {}), created: Number(t.created) || Date.now() });
  }
  return out;
}

const readAll = async (): Promise<Record<string, Task[]>> => JSON.parse(await fs.readFile(FILE(), "utf8").catch(e => { if (e.code === "ENOENT") return "{}"; throw e; }));
export async function loadTasks(dir: string): Promise<Task[]> { return cleanTasks((await readAll())[dir]); }
export async function saveTasks(dir: string, tasks: unknown): Promise<Task[]> {
  const all = await readAll();
  const t = cleanTasks(tasks);
  if (t.length) all[dir] = t; else delete all[dir];
  await fs.mkdir(KERN_HOME, { recursive: true });
  await atomicPrivateWrite(FILE(), JSON.stringify(all, null, 2));
  return t;
}

/** Frase corta con el estado del proyecto, para que Voran la diga al abrir Celyn */
export function summaryText(name: string, s: { branch: string; ahead: number; behind: number; changes: number; todos: number; tasks: number }, hour = new Date().getHours()): string {
  const hi = hour < 6 ? "Buenas noches" : hour < 13 ? "Buenos días" : hour < 20 ? "Buenas tardes" : "Buenas noches";
  const bits: string[] = [];
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  if (s.ahead) bits.push(`${n(s.ahead, "commit sin subir", "commits sin subir")}`);
  if (s.behind) bits.push(`${n(s.behind, "commit por bajar", "commits por bajar")}`);
  if (s.changes) bits.push(`${n(s.changes, "archivo con cambios", "archivos con cambios")}`);
  if (s.tasks) bits.push(`${n(s.tasks, "tarea pendiente", "tareas pendientes")}`);
  if (s.todos) bits.push(`${n(s.todos, "nota TODO en el código", "notas TODO en el código")}`);
  return `${hi}. ${name}${s.branch ? `, en la rama ${s.branch}` : ""}: ` + (bits.length ? bits.join(", ") + "." : "todo limpio, nada pendiente.");
}
