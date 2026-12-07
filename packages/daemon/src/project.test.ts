import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listDir, detectChecks, runCheck } from "./project.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kern-proj-"));

describe("project", () => {
  it("listDir: carpetas primero, oculta .git y node_modules", async () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, "src")); fs.mkdirSync(path.join(d, ".git")); fs.mkdirSync(path.join(d, "node_modules"));
    fs.writeFileSync(path.join(d, "a.txt"), "x");
    const r = await listDir(d);
    expect(r.entries.map((e) => e.name)).toEqual(["src", "a.txt"]);
    expect(r.entries[0].dir).toBe(true);
  });
  it("detectChecks lee los scripts de package.json", async () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ scripts: { test: "x", lint: "y", start: "z" } }));
    expect((await detectChecks(d)).map((c) => c.command)).toEqual(["npm test", "npm run lint"]);
  });
  it("runCheck devuelve código, salida y detecta el timeout", async () => {
    const ok = await runCheck(os.tmpdir(), "echo hola");
    expect(ok.code).toBe(0); expect(ok.output).toContain("hola");
    expect((await runCheck(os.tmpdir(), "exit 3")).code).toBe(3);
    expect((await runCheck(os.tmpdir(), `node -e "setTimeout(()=>{},5000)"`, 300)).timedOut).toBe(true);
  });
});
