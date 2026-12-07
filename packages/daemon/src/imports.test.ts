import { test, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { relativeSpecs, resolveSpec, collectImports, packageName } from "./imports.js";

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

test("packageName reconoce paquetes normales, con ámbito y descarta relativos y de Node", () => {
  expect(packageName("react")).toBe("react");
  expect(packageName("lodash/fp")).toBe("lodash");
  expect(packageName("@scope/pkg/sub")).toBe("@scope/pkg");
  expect(packageName("./x")).toBeNull();
  expect(packageName("node:fs")).toBeNull();
  expect(packageName("fs")).toBeNull();
});

test("collectImports incluye los tipos de paquetes (types, main→.d.ts y @types) y no su código", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kern-types-"));
  const w = (f: string, c: string) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); };
  w("a.ts", `import { hola } from "mi-lib";\nimport _ from "viejo";\nimport { Q } from "@sc/q";\n`);
  w("node_modules/mi-lib/package.json", JSON.stringify({ name: "mi-lib", types: "dist/index.d.ts" }));
  w("node_modules/mi-lib/dist/index.d.ts", `export * from "./util"; export declare function hola(): string;`);
  w("node_modules/mi-lib/dist/util.d.ts", `export declare const u: number;`);
  w("node_modules/mi-lib/dist/index.js", `module.exports = {}`);
  w("node_modules/@types/viejo/package.json", JSON.stringify({ name: "@types/viejo" }));
  w("node_modules/@types/viejo/index.d.ts", `declare const v: number; export default v;`);
  w("node_modules/@sc/q/package.json", JSON.stringify({ name: "@sc/q", main: "lib/q.js" }));
  w("node_modules/@sc/q/lib/q.d.ts", `export declare class Q {}`);
  return collectImports(path.join(d, "a.ts")).then((r) => {
    const rel = r.map((f) => path.relative(d, f.path).split(path.sep).join("/")).sort();
    expect(rel).toEqual([
      "node_modules/@sc/q/lib/q.d.ts", "node_modules/@sc/q/package.json",
      "node_modules/@types/viejo/index.d.ts", "node_modules/@types/viejo/package.json",
      "node_modules/mi-lib/dist/index.d.ts", "node_modules/mi-lib/dist/util.d.ts", "node_modules/mi-lib/package.json",
    ]);
  });
});
