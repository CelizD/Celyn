import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { searchFiles, replaceFiles, undoReplace } from "./search.js";
import { readLog } from "./logs.js";

const proj = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "kern-s-"));
  fs.mkdirSync(path.join(d, "src")); fs.mkdirSync(path.join(d, "node_modules"));
  fs.writeFileSync(path.join(d, "src/a.ts"), "const foo = 1;\nconst Foo2 = foo + 1;\n");
  fs.writeFileSync(path.join(d, "notas.md"), "foo en markdown\n");
  fs.writeFileSync(path.join(d, "node_modules/x.js"), "foo");
  fs.writeFileSync(path.join(d, "bin.dat"), Buffer.from([102, 111, 111, 0, 1]));
  return d;
};

describe("search", () => {
  it("busca ignorando node_modules y binarios, con línea y columna", async () => {
    const r = await searchFiles(proj(), "foo");
    expect(r.matches.map((m) => `${m.file}:${m.line}`)).toEqual(["notas.md:1", "src/a.ts:1", "src/a.ts:2"]);
    expect(r.matches[1].col).toBe(7);
  });
  it("respeta mayúsculas, regex y filtro de archivos", async () => {
    const d = proj();
    expect((await searchFiles(d, "Foo", { caseSensitive: true })).matches).toHaveLength(1);
    expect((await searchFiles(d, "fo+\\d", { regex: true })).matches).toHaveLength(1);
    expect((await searchFiles(d, "foo", { include: "*.md" })).matches.map((m) => m.file)).toEqual(["notas.md"]);
  });
  it("reemplaza solo en los archivos pedidos y nunca fuera del proyecto", async () => {
    const d = proj();
    const r = await replaceFiles(d, "foo", "bar", { caseSensitive: true }, ["src/a.ts"]);
    expect(r).toEqual({ changed: 1, replacements: 2 });
    expect(fs.readFileSync(path.join(d, "src/a.ts"), "utf8")).toContain("const bar = 1;");
    expect(fs.readFileSync(path.join(d, "notas.md"), "utf8")).toContain("foo");
    await expect(replaceFiles(d, "a", "b", {}, ["../../etc/passwd"])).rejects.toThrow(/fuera/);
    // deshacer: restaura si el archivo no cambió después
    expect(await undoReplace()).toEqual({ restored: 1, skipped: 0 });
    expect(fs.readFileSync(path.join(d, "src/a.ts"), "utf8")).toContain("const foo = 1;");
    await replaceFiles(d, "foo", "baz", { caseSensitive: true }, ["src/a.ts"]);
    fs.appendFileSync(path.join(d, "src/a.ts"), "// editado a mano\n");
    expect(await undoReplace()).toEqual({ restored: 0, skipped: 1 });
  });
});

describe("logs", () => {
  it("lee el final, lo nuevo y detecta truncado", async () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kern-l-")), "app.log");
    fs.writeFileSync(f, "uno\ndos\n");
    const a = await readLog(f, -1);
    expect(a.text).toBe("uno\ndos\n");
    fs.appendFileSync(f, "tres\n");
    const b = await readLog(f, a.offset);
    expect(b.text).toBe("tres\n");
    fs.writeFileSync(f, "x\n");
    const c = await readLog(f, b.offset);
    expect(c.reset).toBe(true);
  });
});
