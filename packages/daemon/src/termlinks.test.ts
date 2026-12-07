import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { liveCwd, resolveTerminalPath } from "./termlinks.js";

describe("enlaces de la terminal", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kern-tl-"));
  fs.mkdirSync(path.join(d, "src")); fs.writeFileSync(path.join(d, "src/a.ts"), "x");
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "kern-tl2-")); fs.writeFileSync(path.join(other, "b.txt"), "y");

  it("resuelve rutas relativas, absolutas y con prefijo a/ b/ de git", async () => {
    expect(await resolveTerminalPath([d], "src/a.ts")).toBe(path.join(d, "src/a.ts"));
    expect(await resolveTerminalPath([d], "b/src/a.ts")).toBe(path.join(d, "src/a.ts"));
    expect(await resolveTerminalPath([d], path.join(d, "src/a.ts"))).toBe(path.join(d, "src/a.ts"));
    expect(await resolveTerminalPath([d], '"src/a.ts"')).toBe(path.join(d, "src/a.ts"));
  });
  it("prueba varias carpetas base y descarta lo que no existe o es una carpeta", async () => {
    expect(await resolveTerminalPath([d, other], "b.txt")).toBe(path.join(other, "b.txt"));
    expect(await resolveTerminalPath([d], "src")).toBeNull();
    expect(await resolveTerminalPath([d], "nada.ts")).toBeNull();
    expect(await resolveTerminalPath([d], "")).toBeNull();
  });
  it("la carpeta actual de un proceso se lee en vivo (Linux y macOS) o cae a la inicial", async () => {
    const cwd = await liveCwd(process.pid, "/fallback");
    if (process.platform === "win32") expect(cwd).toBe("/fallback");
    else expect(fs.realpathSync(cwd)).toBe(fs.realpathSync(process.cwd()));
    expect(await liveCwd(999999999, "/fallback")).toBe("/fallback");
  });
});
