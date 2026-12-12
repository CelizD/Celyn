import { test, expect, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atomicPrivateWrite } from "./atomic.js";

test("AT-07: interruption before rename and disk-full error preserve original", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "celyn-atomic-"));
  const file = path.join(home, "settings.json");
  try {
    await atomicPrivateWrite(file, '{"old":true}');
    const mock = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("simulated ENOSPC"), { code: "ENOSPC" }));
    try { await expect(atomicPrivateWrite(file, '{"new":true}')).rejects.toThrow("ENOSPC"); } finally { mock.mockRestore(); }
    expect(await fs.readFile(file, "utf8")).toBe('{"old":true}');
    expect(await fs.readdir(home)).toEqual(["settings.json"]);
    await atomicPrivateWrite(file, '{"new":true}');
    expect(await fs.readFile(file, "utf8")).toBe('{"new":true}');
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
