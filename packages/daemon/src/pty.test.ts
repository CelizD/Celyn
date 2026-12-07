import { describe, it, expect } from "vitest";
import { PtyManager } from "./pty.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("PtyManager", () => {
  it("runs commands and keeps buffer for reattach", async () => {
    const m = new PtyManager({ history: false });
    const s = m.create("t1", 80, 24, "/tmp", "bash");
    m.write("t1", "echo kern-hi\n");
    await wait(800);
    expect(s.buffer).toContain("kern-hi");
    // simulated reattach: session is still alive and buffer intact
    expect(m.get("t1")?.buffer).toContain("kern-hi");
    m.killAll();
  });
});
