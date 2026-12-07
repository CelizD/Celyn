import { describe, it, expect } from "vitest";
import os from "node:os";
import { PtyManager } from "./pty.js";

const win = process.platform === "win32";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("PtyManager", () => {
  it("runs commands and keeps buffer for reattach", async () => {
    const m = new PtyManager({ history: false });
    const s = m.create("t1", 80, 24, os.tmpdir(), win ? "cmd.exe" : "bash");
    m.write("t1", win ? "echo kern-hi\r" : "echo kern-hi\n");
    await wait(win ? 2500 : 800);
    expect(s.buffer).toContain("kern-hi");
    // simulated reattach: session is still alive and buffer intact
    expect(m.get("t1")?.buffer).toContain("kern-hi");
    m.killAll();
  });
});
