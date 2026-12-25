import { envv } from "./env.js";
// Auditoría local (F06.07 / AT-07): una línea JSON por evento, encadenada con SHA-256 para que
// la modificación o eliminación de líneas sea detectable (no impide a quien tenga acceso al disco
// reescribir toda la cadena; para eso se necesitaría un ancla externa). Permisos 0600, rotación por tamaño.
import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";

const file = () => path.join(KERN_HOME, "audit.log");
export const AUDIT_FILE = path.join(KERN_HOME, "audit.log");
const maxBytes = () => Math.max(1024, Number(envv("AUDIT_MAX_BYTES")) || 5 * 1024 * 1024);
const keepFiles = () => Math.max(1, Number(envv("AUDIT_KEEP")) || 5);
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

let head: string | null = null; // hash de la última línea escrita
let queue: Promise<unknown> = Promise.resolve();
const status = { failures: 0, lastError: "" };
export const auditStatus = () => ({ ...status });
/** Solo para pruebas: olvida el estado en memoria (p. ej. tras cambiar KERN_HOME). */
export const _resetAudit = () => { head = null; queue = Promise.resolve(); status.failures = 0; status.lastError = ""; };

async function lastHash(): Promise<string> {
  const raw = await fs.readFile(file(), "utf8").catch(() => "");
  const lines = raw.split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) { try { const h = JSON.parse(lines[i]).h; if (typeof h === "string") return h; } catch {} }
  return "";
}
async function rotate() {
  const f = file();
  for (let i = keepFiles() - 1; i >= 1; i--) await fs.rename(`${f}.${i}`, `${f}.${i + 1}`).catch(() => {});
  await fs.rename(f, `${f}.1`);
  await fs.rm(`${f}.${keepFiles() + 1}`, { force: true }).catch(() => {});
}
async function write(event: string, data: Record<string, unknown>, ip: string) {
  await fs.mkdir(KERN_HOME, { recursive: true, mode: 0o700 });
  if (head === null) head = await lastHash();
  const size = (await fs.stat(file()).catch(() => null))?.size ?? 0;
  if (size >= maxBytes()) await rotate();
  const { h: _h, ...clean } = data;
  const body = JSON.stringify({ ...clean, t: new Date().toISOString(), event, ip, prev: head });
  const h = sha(body);
  const h0 = await fs.open(file(), "a", 0o600);
  try { await h0.chmod(0o600).catch(() => {}); await h0.appendFile(JSON.stringify({ ...JSON.parse(body), h }) + "\n"); await h0.sync(); } finally { await h0.close(); }
  head = h;
}
/** Nunca lanza: un fallo de auditoría no debe tumbar la petición, pero queda registrado y es observable. */
export function audit(event: string, data: Record<string, unknown> = {}, ip = ""): Promise<void> {
  const p = queue.then(() => write(event, data, ip)).then(() => {}, (e) => {
    status.failures++; status.lastError = String((e as Error)?.message ?? e).slice(0, 200); head = null;
    console.error("[audit] no se pudo escribir:", status.lastError);
  });
  queue = p;
  return p;
}
/** Espera a que se escriban los eventos pendientes (apagado ordenado). Nunca lanza. */
export const flushAudit = (): Promise<void> => queue.then(() => {}, () => {});
export async function readAudit(n = 200) {
  const raw = await fs.readFile(file(), "utf8").catch(() => "");
  const out: unknown[] = [];
  for (const l of raw.split("\n").filter(Boolean).slice(-n)) { try { out.push(JSON.parse(l)); } catch { out.push({ event: "audit.corrupt-line" }); } }
  return out;
}
/** Comprueba la cadena del archivo actual. Las líneas anteriores a la cadena (sin `h`) se aceptan como heredadas. */
export async function verifyAudit(): Promise<{ ok: boolean; lines: number; chained: number; brokenAt: number | null }> {
  const lines = (await fs.readFile(file(), "utf8").catch(() => "")).split("\n").filter(Boolean);
  let prev: string | null = null, chained = 0;
  for (let i = 0; i < lines.length; i++) {
    let o: any; try { o = JSON.parse(lines[i]); } catch { return { ok: false, lines: lines.length, chained, brokenAt: i + 1 }; }
    if (typeof o.h !== "string") { if (chained) return { ok: false, lines: lines.length, chained, brokenAt: i + 1 }; continue; }
    const { h, ...rest } = o;
    if (sha(JSON.stringify(rest)) !== h || (prev !== null && rest.prev !== prev)) return { ok: false, lines: lines.length, chained, brokenAt: i + 1 };
    prev = h; chained++;
  }
  return { ok: true, lines: lines.length, chained, brokenAt: null };
}
