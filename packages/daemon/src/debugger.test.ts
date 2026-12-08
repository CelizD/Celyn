import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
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

  it("rechaza lo que no es un script depurable", async () => {
    await expect(startDebug("t2", "x.rb", dir)).rejects.toThrow(/admite Node/);
    await expect(startDebug("../mal", "app.js", dir)).rejects.toThrow(/id inválido/);
    expect(() => debugState("nadie")).toThrow(/No hay una sesión/);
  });

  it("depura TypeScript: puntos de parada en la línea del .ts, variables y evaluación", async () => {
    fs.writeFileSync(path.join(dir, "calc.ts"), [
      "interface Par { a: number; b: number }",
      "function mul(p: Par): number {",
      "  const r: number = p.a * p.b;", // 3
      "  return r;",
      "}",
      "const v: number = mul({ a: 6, b: 7 });",
      "console.log('mul', v);",
      "",
    ].join("\n"));
    let st = await startDebug("ts1", "calc.ts", dir, [], [{ file: "calc.ts", line: 3 }]);
    expect(st.status, JSON.stringify(st.output)).toBe("paused");
    st = (await debugCommand("ts1", "continue")) as any;
    expect(st.frames[0]).toMatchObject({ fn: "mul", line: 3 });
    expect(path.basename(st.frames[0].file)).toBe("calc.ts");
    expect(st.scopes.find((x) => x.name === "Local")!.vars.map((v) => v.name)).toContain("p");
    expect(((await debugCommand("ts1", "evaluate", { expr: "p.a + p.b" })) as any).result).toBe("13");
    st = (await debugCommand("ts1", "continue", { wait: 8000 })) as any;
    expect(st.status).toBe("exited");
    expect(debugState("ts1").output.join("\n")).toContain("mul 42");
  }, 30000);

  it("depura TypeScript con enum y namespace: las líneas siguen siendo las del .ts", async () => {
    fs.writeFileSync(path.join(dir, "en.ts"), [
      "enum Color { Rojo, Verde }",
      "namespace N { export const k = 2 }",
      "function f(c: Color): number {",
      "  const r = c + N.k;", // 4
      "  return r;",          // 5
      "}",
      "console.log('v', f(Color.Verde));",
      "",
    ].join("\n"));
    let st = await startDebug("ts2", "en.ts", dir, [], [{ file: "en.ts", line: 5 }]);
    expect(st.status, JSON.stringify(st.output)).toBe("paused");
    st = (await debugCommand("ts2", "continue")) as any;
    expect(st.frames[0]).toMatchObject({ fn: "f", line: 5 });
    expect(st.scopes.find((x) => x.name === "Local")!.vars).toEqual(expect.arrayContaining([{ name: "r", value: "3", type: "number" }]));
    st = (await debugCommand("ts2", "stepOut")) as any;
    expect(st.frames[0].line).toBe(7);
    st = (await debugCommand("ts2", "continue", { wait: 8000 })) as any;
    expect(st.status).toBe("exited");
    expect(debugState("ts2").output.join("\n")).toContain("v 3");
  }, 30000);

  const hasPython = (() => { try { return spawnSync(process.platform === "win32" ? "python" : "python3", ["--version"]).status === 0; } catch { return false; } })();
  it.skipIf(!hasPython)("depura Python: parada, pila, variables, evaluar, pasos y salida", async () => {
    fs.writeFileSync(path.join(dir, "app.py"), [
      "def suma(a, b):",
      "    total = a + b",      // 2
      "    return total",       // 3
      "",
      "x = suma(2, 3)",         // 5
      "print('resultado', x)",  // 6
      "",
    ].join("\n"));
    let st = await startDebug("py1", "app.py", dir, [], [{ file: "app.py", line: 3 }]);
    expect(st.status, JSON.stringify(st.output)).toBe("paused");
    expect(st.reason).toBe("Break on start");
    st = (await debugCommand("py1", "continue")) as any;
    expect(st.status).toBe("paused");
    expect(st.frames[0]).toMatchObject({ fn: "suma", line: 3 });
    expect(path.basename(st.frames[0].file)).toBe("app.py");
    expect(st.frames[1]).toMatchObject({ fn: "(módulo)", line: 5 });
    expect(st.scopes.find((x) => x.name === "Local")!.vars).toEqual(expect.arrayContaining([{ name: "a", value: "2", type: "int" }, { name: "b", value: "3", type: "int" }, { name: "total", value: "5", type: "int" }]));
    expect(((await debugCommand("py1", "evaluate", { expr: "a * 10 + b" })) as any).result).toBe("23");
    expect(((await debugCommand("py1", "evaluate", { expr: "noExiste" })) as any).result).toMatch(/^Error: NameError/);
    st = (await debugCommand("py1", "stepOver")) as any;
    expect(st.status).toBe("paused");
    expect(st.frames[0]).toMatchObject({ fn: "(módulo)", line: 6 }); // tras el return no hay otra línea que ejecutar en la 5
    st = (await debugCommand("py1", "continue", { wait: 8000 })) as any;
    expect(st.status).toBe("exited");
    expect(st.exitCode).toBe(0);
    expect(debugState("py1").output.join("\n")).toContain("resultado 5");
  }, 30000);

  it.skipIf(!hasPython)("Python: una excepción sin capturar muestra el traceback y termina con código 1", async () => {
    fs.writeFileSync(path.join(dir, "mal.py"), "x = 1\nraise ValueError('boom')\n");
    let st = await startDebug("py2", "mal.py", dir);
    st = (await debugCommand("py2", "continue", { wait: 8000 })) as any;
    expect(st.status).toBe("exited");
    expect(st.exitCode).toBe(1);
    expect(debugState("py2").output.join("\n")).toMatch(/ValueError: boom/);
  }, 30000);

  it.skipIf(!hasPython)("Python: pausa un programa que corre y aplica puntos de parada puestos en caliente", async () => {
    fs.writeFileSync(path.join(dir, "bucle.py"), [
      "import time",
      "n = 0",
      "while n < 4000:",
      "    n += 1",       // 4
      "    time.sleep(0.01)",
      "print('fin', n)",
      "",
    ].join("\n"));
    let st = await startDebug("py3", "bucle.py", dir);
    expect(st.status).toBe("paused");
    st = (await debugCommand("py3", "continue", { wait: 300 })) as any;
    expect(st.status).toBe("running");
    st = (await debugCommand("py3", "pause")) as any;
    expect(st.status).toBe("paused");
    expect(path.basename(st.frames[0].file)).toBe("bucle.py");
    // punto de parada puesto con el programa corriendo
    await debugCommand("py3", "continue");
    await debugCommand("py3", "breakpoints", { file: "bucle.py", lines: [4] });
    const end = Date.now() + 8000;
    while (debugState("py3").status !== "paused" && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    st = debugState("py3");
    expect(st.status).toBe("paused");
    expect(st.frames[0].line).toBe(4);
    await debugCommand("py3", "stop");
  }, 30000);

  it.skipIf(!hasPython)("Python: un print que llega en varias escrituras sale en una sola línea", async () => {
    fs.writeFileSync(path.join(dir, "trozos.py"), "import sys, time\nsys.stdout.write('lis'); sys.stdout.flush(); time.sleep(0.15)\nsys.stdout.write('to '); sys.stdout.flush(); time.sleep(0.15)\nprint('42')\n");
    await startDebug("py4", "trozos.py", dir);
    const st = (await debugCommand("py4", "continue", { wait: 8000 })) as any;
    expect(st.status).toBe("exited");
    expect(debugState("py4").output).toContain("listo 42");
  }, 30000);
});
