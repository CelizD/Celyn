import { test, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { relativeSpecs, resolveSpec, collectImports } from "./imports.js";

function proj() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kern-imp-"));
  const w = (f: string, c: string) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); };
  w("a.ts", `import { b } from "./b.js";\nimport x from "./lib";\nimport fs from "node:fs";\nconst y = await import("./dyn");`);
  w("b.ts", `export const b = 1; import "./c";`);
  w("c.ts", `export const c = 2; import "../outside"; `);
  w("lib/index.ts", `export default 3;`);
  w("dyn.js", `module.exports = require("./b");`);
  w("node_modules/z/index.js", "x");
  return d;
}

test("relativeSpecs ignora paquetes y módulos de node", () => {
  expect(relativeSpecs(`import a from "./a"; import b from "react"; const c = require("../c"); import("./d"); import "./e"; export * from "./f";`).sort())
    .toEqual(["../c", "./a", "./d", "./e", "./f"]);
});

test("resolveSpec resuelve .js→.ts, carpetas con index y extensiones omitidas", async () => {
  const d = proj();
  expect(await resolveSpec(path.join(d, "a.ts"), "./b.js")).toBe(path.join(d, "b.ts"));
  expect(await resolveSpec(path.join(d, "a.ts"), "./lib")).toBe(path.join(d, "lib", "index.ts"));
  expect(await resolveSpec(path.join(d, "a.ts"), "./dyn")).toBe(path.join(d, "dyn.js"));
  expect(await resolveSpec(path.join(d, "a.ts"), "./nada")).toBeNull();
});

test("collectImports recorre la clausura sin repetir ni salirse a lo inexistente", async () => {
  const d = proj();
  const r = await collectImports(path.join(d, "a.ts"));
  expect(r.map((f) => path.relative(d, f.path)).sort()).toEqual(["b.ts", "c.ts", "dyn.js", path.join("lib", "index.ts")].sort());
  expect(r.find((f) => f.path.endsWith("b.ts"))!.content).toContain("export const b");
});
