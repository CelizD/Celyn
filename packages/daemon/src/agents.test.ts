import { describe, it, expect } from "vitest";
import { shellFor } from "./agents.js";

describe("shellFor", () => {
  it("usa bash en Linux/Mac", () => {
    expect(shellFor('claude "$KERN_PROMPT"', "linux")).toEqual({ shell: "bash", args: ["-lc", 'claude "$KERN_PROMPT"'] });
  });
  it("traduce variables a PowerShell en Windows", () => {
    const r = shellFor('claude "$KERN_PROMPT" --mem $KERN_MEMORY', "win32");
    expect(r.shell).toBe("powershell.exe");
    expect(r.args[2]).toBe('claude "$env:KERN_PROMPT" --mem $env:KERN_MEMORY');
  });
  it("no duplica $env:", () => {
    expect(shellFor('echo $env:KERN_PROMPT', "win32").args[2]).toBe('echo $env:KERN_PROMPT');
  });
});

describe("grabación de replay (openReplay)", () => {
  it("crea la carpeta que falta antes de abrir el archivo y escribe sin errores", async () => {
    const { openReplay } = await import("./agents.js");
    const fsp = await import("node:fs/promises"); const os = await import("node:os"); const path = await import("node:path");
    const base = await fsp.mkdtemp(path.join(os.tmpdir(), "kern-rp-")); const dir = path.join(base, "no", "existe");
    const unhandled: unknown[] = []; const h = (e: unknown) => unhandled.push(e); process.on("uncaughtException", h);
    const rec = openReplay("a1", dir);
    rec.write('{"t":1,"d":"x"}\n'); await new Promise<void>((r) => rec.end(r));
    process.off("uncaughtException", h);
    expect(unhandled).toEqual([]);
    expect(await fsp.readFile(path.join(dir, "a1.jsonl"), "utf8")).toBe('{"t":1,"d":"x"}\n');
  });
  it("un error del flujo no se convierte en excepción no controlada", async () => {
    const { openReplay } = await import("./agents.js");
    const fsp = await import("node:fs/promises"); const os = await import("node:os"); const path = await import("node:path");
    const base = await fsp.mkdtemp(path.join(os.tmpdir(), "kern-rp-")); await fsp.mkdir(path.join(base, "a1.jsonl")); // es una carpeta: abrir falla (EISDIR)
    const unhandled: unknown[] = []; const h = (e: unknown) => unhandled.push(e); process.on("uncaughtException", h);
    const rec = openReplay("a1", base); rec.write("x");
    await new Promise((r) => setTimeout(r, 100)); process.off("uncaughtException", h);
    expect(unhandled).toEqual([]);
  });
});
