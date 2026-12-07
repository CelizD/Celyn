import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startDebug, debugCommand, debugState, stopAllDebug } from "./debugger.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kern-dbg-"));
const file = path.join(dir, "app.js");
fs.writeFileSync(file, [
  "function suma(a, b) {",
  "  const total = a + b;",   // 2
  "  return total;",          // 3
  "}",
  "const x = suma(2, 3);",    // 5
  "console.log('resultado', x);",
  "",
].join("\n"));

afterAll(() => stopAllDebug());

describe("depurador", () => {
  it("se detiene en un punto de parada, muestra variables, evalúa, avanza y termina", async () => {
    let st = await startDebug("t1", "app.js", dir, [], [{ file: "app.js", line: 3 }]);
    // --inspect-brk para primero en la 1.ª línea; sin continuar no llegaría al punto de parada
    expect(st.status, JSON.stringify(st.output)).toBe("paused");
    st = (await debugCommand("t1", "continue")) as any;
    expect(st.status).toBe("paused");
    expect(st.frames[0]).toMatchObject({ fn: "suma", line: 3 });
    expect(path.basename(st.frames[0].file)).toBe("app.js");
    const local = st.scopes.find((s) => s.name === "Local")!;
    expect(local.vars).toEqual(expect.arrayContaining([{ name: "a", value: "2", type: "number" }, { name: "b", value: "3", type: "number" }, { name: "total", value: "5", type: "number" }]));
    expect(((await debugCommand("t1", "evaluate", { expr: "a * 10 + b" })) as any).result).toBe("23");
    expect(((await debugCommand("t1", "evaluate", { expr: "noExiste" })) as any).result).toMatch(/^Error: .*noExiste/);
    st = (await debugCommand("t1", "stepOut")) as any;
    expect(st.status).toBe("paused");
    expect(st.frames[0].line).toBeGreaterThanOrEqual(5);
    st = (await debugCommand("t1", "continue", { wait: 8000 })) as any;
    expect(st.status).toBe("exited");
    expect(st.exitCode).toBe(0);
    expect(debugState("t1").output.join("\n")).toContain("resultado 5");
  }, 30000);

  it("rechaza lo que no es un script de Node", async () => {
    await expect(startDebug("t2", "x.py", dir)).rejects.toThrow(/solo admite/);
    await expect(startDebug("../mal", "app.js", dir)).rejects.toThrow(/id inválido/);
    expect(() => debugState("nadie")).toThrow(/No hay una sesión/);
  });
});
