import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { redact } from "./redact.js";
import { KERN_HOME } from "./layouts.js";

const FILE = path.join(KERN_HOME, "audit.log");
const MAX = 1024 * 1024;
const KEEP = 3;
const safeFields = new Set(["path", "provider", "number", "inline", "all", "cleared", "coverage", "only", "files", "replacements", "historyRecord", "historyRedact", "historyDays", "status"]);
const checksum = (value: unknown) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function auditRecord(event: string, data: Record<string, unknown>, ip: string) {
  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!safeFields.has(key)) continue;
    if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) metadata[key] = value;
    else if (key === "provider" && (value === "github" || value === "gitlab")) metadata[key] = value;
    else if (key === "path" && typeof value === "string") {
      // Never retain arbitrary URL segments, query strings, capability links or file paths.
      const p = value.split(/[?#]/)[0];
      metadata.path = p === "/ws" ? p : p.startsWith("/api/") ? "/api/" + (p.split("/")[2]?.match(/^[a-z-]{1,32}$/)?.[0] ?? "[redacted]") : "[redacted]";
    }
  }
  return { t: new Date().toISOString(), event: redact(event).slice(0, 80), ip: /^[0-9a-f:.]{1,64}$/i.test(ip) ? ip : "", ...metadata };
}
export class AuditLog {
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private failures = 0;
  private lastError: string | null = null;
  constructor(private file = FILE, private max = MAX, private keep = KEEP) {}
  private failed(e: unknown) {
    this.failures++;
    this.lastError = typeof e === "object" && e && "code" in e ? String(e.code).slice(0, 40) : "AUDIT_ERROR";
    if (this.failures === 1) console.error("Celyn: auditoría no disponible", this.lastError);
  }
  status() { return { failures: this.failures, lastError: this.lastError }; }
  write(event: string, data: Record<string, unknown> = {}, ip = ""): Promise<void> {
    if (this.pending >= 1024) { this.failed({ code: "AUDIT_QUEUE_FULL" }); return Promise.resolve(); }
    const record = auditRecord(event, data, ip);
    const line = JSON.stringify({ ...record, hash: checksum(record) }) + "\n";
    this.pending++;
    const op = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const stat = await fs.lstat(this.file).catch(e => { if (e.code === "ENOENT") return null; throw e; });
      if (stat && !stat.isFile()) throw new Error("invalid audit file");
      if (stat && stat.size + Buffer.byteLength(line) > this.max) {
        await fs.rm(this.file + "." + this.keep, { force: true });
        for (let i = this.keep - 1; i >= 1; i--) await fs.rename(this.file + "." + i, this.file + "." + (i + 1)).catch(e => { if (e.code !== "ENOENT") throw e; });
        await fs.rename(this.file, this.file + ".1");
      }
      const handle = await fs.open(this.file, "a", 0o600);
      try { if (process.platform !== "win32") await handle.chmod(0o600); await handle.writeFile(line); await handle.sync(); } finally { await handle.close(); }
    }).catch(e => this.failed(e)).finally(() => { this.pending--; });
    this.queue = op;
    return op;
  }
  async read(n = 200) {
    await this.queue;
    const limit = Number.isFinite(n) ? Math.min(500, Math.max(1, Math.trunc(n))) : 200;
    const events: unknown[] = [];
    let invalid = 0, legacy = 0;
    for (let i = this.keep; i >= 0; i--) {
      const file = i ? this.file + "." + i : this.file;
      try {
        const st = await fs.lstat(file);
        if (!st.isFile() || st.size > this.max) { invalid++; continue; }
        for (const line of (await fs.readFile(file, "utf8")).split("\n").filter(Boolean)) {
          try {
            const { hash, ...record } = JSON.parse(line);
            if (typeof hash !== "string") { legacy++; continue; }
            if (checksum(record) !== hash) { invalid++; continue; }
            events.push({ ...record, hash });
          } catch { invalid++; }
        }
      } catch (e: any) { if (e.code !== "ENOENT") this.failed(e); }
    }
    return { events: events.slice(-limit), integrity: { invalid, legacy }, ...this.status() };
  }
}
export const auditLog = new AuditLog();
