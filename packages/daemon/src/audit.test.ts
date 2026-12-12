import { test, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AuditLog } from "./audit.js";

test("AT-07: rotation, redaction, record integrity, bounds and visible failures", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "celyn-audit-"));
  try {
    const file = path.join(home, "audit.log");
    const log = new AuditLog(file, 700, 2);
    await Promise.all(Array.from({ length: 30 }, (_, i) => log.write("api.POST", { path: "/api/run?token=secret", command: "SECRET_COMMAND", number: i }, "127.0.0.1")));
    const files = await fs.readdir(home);
    expect(files.length).toBeLessThanOrEqual(3);
    for (const f of files) {
      const raw = await fs.readFile(path.join(home, f), "utf8");
      expect(raw).not.toMatch(/SECRET_COMMAND|token=secret/);
      expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(700);
    }
    expect((await log.read(2)).events).toHaveLength(2);
    const raw = await fs.readFile(file, "utf8");
    await fs.writeFile(file, raw.replace("api.POST", "tampered"));
    expect((await log.read()).integrity.invalid).toBe(1);
    const blocked = new AuditLog(home);
    await blocked.write("test");
    expect(blocked.status().failures).toBe(1);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
