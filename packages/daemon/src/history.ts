import { createWriteStream, type WriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { makeStreamRedactor } from "./redact.js";
import { getSettings } from "./settings.js";

export const HISTORY_DIR = path.join(KERN_HOME, "history");
const MAX_BYTES = 8_000_000; // por sesión; al superarlo se rota a .1 (se conservan ~2 archivos)
const safeId = (id: string) => /^[\w-]+$/.test(id);

export interface Recorder { write(d: string): void; end(): void }

/** Graba la salida de una terminal: una línea JSON {t, d} por fragmento */
export function makeRecorder(id: string): Recorder {
  const cfg = getSettings();
  if (!safeId(id) || !cfg.historyRecord) return { write() {}, end() {} };
  const raw = makeRawRecorder(id);
  if (!cfg.historyRedact) return raw;
  const red = makeStreamRedactor((safe) => raw.write(safe));   // los secretos se tachan antes de llegar al disco
  return { write: (d) => red.push(d), end: () => { red.flush(); raw.end(); } };
}

function makeRawRecorder(id: string): Recorder {
  let stream: WriteStream | undefined;
  let bytes = 0;
  const file = path.join(HISTORY_DIR, id + ".jsonl");
  const open = async () => {
    await fs.mkdir(HISTORY_DIR, { recursive: true });
    bytes = await fs.stat(file).then((s) => s.size).catch(() => 0);
    stream = createWriteStream(file, { flags: "a" });
    stream.on("error", () => {}); // disco lleno o carpeta borrada: se pierde el historial, no el daemon
  };
  const ready = open();
  const pending: string[] = [];
  return {
    write(d) {
      const line = JSON.stringify({ t: Date.now(), d }) + "\n";
      if (!stream) { pending.push(line); ready.then(() => { while (pending.length) stream!.write(pending.shift()!); }).catch(() => {}); return; }
      bytes += line.length;
      if (bytes > MAX_BYTES) {
        stream.end();
        fs.rename(file, path.join(HISTORY_DIR, id + ".1.jsonl")).catch(() => {}).finally(() => { bytes = 0; stream = createWriteStream(file, { flags: "a" }); stream.on("error", () => {}); });
        return;
      }
      stream.write(line);
    },
    end() { ready.then(() => stream?.end()).catch(() => {}); },
  };
}

/** Quita secuencias ANSI/OSC y controles; las barras de progreso (\r) se quedan con el último tramo */
export function cleanLine(raw: string): string {
  const s = raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[()][A-Za-z0-9]/g, "")
    .replace(/\x1b[=>]/g, "");
  const seg = s.split("\r").filter((x) => x !== "").pop() ?? "";
  return seg.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trimEnd();
}

export interface HLine { t: number; text: string }

export function toLines(events: { t: number; d: string }[]): HLine[] {
  const out: HLine[] = [];
  let buf = "";
  let lastT = 0;
  for (const ev of events) {
    lastT = ev.t;
    buf += ev.d;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      out.push({ t: ev.t, text: cleanLine(buf.slice(0, i)) });
      buf = buf.slice(i + 1);
    }
  }
  if (buf.trim()) out.push({ t: lastT, text: cleanLine(buf) });
  return out;
}

async function readEvents(id: string) {
  const events: { t: number; d: string }[] = [];
  for (const name of [id + ".1.jsonl", id + ".jsonl"]) {
    const raw = await fs.readFile(path.join(HISTORY_DIR, name), "utf8").catch(() => "");
    for (const l of raw.split("\n")) { if (!l) continue; try { events.push(JSON.parse(l)); } catch {} }
  }
  return events;
}

export async function listSessions() {
  const names = await fs.readdir(HISTORY_DIR).catch(() => [] as string[]);
  const ids = [...new Set(names.filter((n) => n.endsWith(".jsonl")).map((n) => n.replace(/(\.1)?\.jsonl$/, "")))];
  return Promise.all(ids.map(async (id) => {
    const st = await fs.stat(path.join(HISTORY_DIR, id + ".jsonl")).catch(() => null);
    return { id, bytes: st?.size ?? 0, last: st?.mtimeMs ?? 0 };
  })).then((r) => r.sort((a, b) => b.last - a.last));
}

export async function searchHistory(q: string, limit = 100) {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const hits: { id: string; t: number; text: string }[] = [];
  for (const s of await listSessions()) {
    for (const l of toLines(await readEvents(s.id))) if (l.text && l.text.toLowerCase().includes(needle)) hits.push({ id: s.id, t: l.t, text: l.text.slice(0, 400) });
  }
  return hits.sort((a, b) => b.t - a.t).slice(0, limit);
}

const stamp = (t: number) => new Date(t).toISOString().replace("T", " ").slice(0, 19);

export async function exportSession(id: string, format: "txt" | "json" | "md") {
  if (!safeId(id)) throw new Error("id inválido");
  const lines = toLines(await readEvents(id));
  if (format === "md") {
    // Markdown listo para pegar en una incidencia o un PR: la salida va en un bloque de código con valla segura
    const body = lines.map((l) => `[${stamp(l.t).slice(11)}] ${l.text}`).join("\n");
    const fence = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    const when = lines.length ? `${stamp(lines[0].t)} a ${stamp(lines[lines.length - 1].t)}` : "sin actividad";
    return `# Sesión de terminal ${id}\n\n- Periodo: ${when}\n- Líneas: ${lines.length}\n\n${fence}text\n${body}\n${fence}\n`;
  }
  return format === "json"
    ? JSON.stringify(lines.map((l) => ({ time: new Date(l.t).toISOString(), text: l.text })), null, 2)
    : lines.map((l) => `[${stamp(l.t)}] ${l.text}`).join("\n") + "\n";
}

export async function clearHistory(id?: string) {
  if (id !== undefined && !safeId(id)) throw new Error("id inválido");
  const names = await fs.readdir(HISTORY_DIR).catch(() => [] as string[]);
  const doomed = names.filter((n) => n.endsWith(".jsonl") && (!id || n === id + ".jsonl" || n === id + ".1.jsonl"));
  await Promise.all(doomed.map((n) => fs.rm(path.join(HISTORY_DIR, n), { force: true })));
  return doomed.length;
}

/** Borra los archivos de historial más antiguos que `days` días (0 = conservar siempre) */
export async function purgeHistory(days: number) {
  if (!days) return 0;
  const limit = Date.now() - days * 86_400_000;
  const names = await fs.readdir(HISTORY_DIR).catch(() => [] as string[]);
  let n = 0;
  for (const f of names) {
    const p = path.join(HISTORY_DIR, f);
    const st = await fs.stat(p).catch(() => null);
    if (st && st.mtimeMs < limit) { await fs.rm(p, { force: true }); n++; }
  }
  return n;
}
