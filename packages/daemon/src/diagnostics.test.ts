import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseProblems, parseTestText, parseVitestJson, parseAudit, findTodos, detectTestCommand, detectProblemTools, resolveProblemFile } from "./diagnostics.js";

describe("diagnostics", () => {
  it("lee tsc, eslint, rustc, go y ruff", () => {
    const p = parseProblems([
      "src/a.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "/p/b.js:3:10: 'x' is defined but never used [Warning/no-unused-vars]",
      "/p/c.js:1:1: Unexpected var [Error/no-var]",
      "src/main.rs:7:9: error[E0425]: cannot find value `y` in this scope",
      "main.go:5:2: undefined: foo",
      "x.py:1:8: F401 `os` imported but unused",
      "ruido que no es un problema",
    ].join("\n"), "x");
    expect(p).toHaveLength(6);
    expect(p[0]).toMatchObject({ file: "src/a.ts", line: 12, col: 5, severity: "error" });
    expect(p[1]).toMatchObject({ severity: "warning", message: "'x' is defined but never used (no-unused-vars)" });
    expect(p[2].severity).toBe("error");
    expect(p[3]).toMatchObject({ file: "src/main.rs", line: 7 });
    expect(p[4]).toMatchObject({ file: "main.go", line: 5 });
    expect(p[5].severity).toBe("warning");
  });

  it("lee resultados de tests en JSON (vitest/jest) y en texto", () => {
    const json = JSON.stringify({ testResults: [{ name: "/p/a.test.ts", status: "failed", assertionResults: [{ fullName: "suma funciona", status: "passed", duration: 3 }, { fullName: "resta falla", status: "failed", failureMessages: ["expected 1 to be 2"] }, { fullName: "pendiente", status: "pending" }] }] });
    const t = parseVitestJson("ruido\n" + json + "\n")!;
    expect(t.map((x) => x.status)).toEqual(["pass", "fail", "skip"]);
    expect(t[1].error).toContain("expected 1");
    expect(parseVitestJson("sin json")).toBeNull();
    const tx = parseTestText("✔ uno (12.5ms)\n✖ dos (3ms)\n  ✓ tres\ntests/t.py::test_a PASSED [ 50%]\ntests/t.py::test_b FAILED");
    expect(tx.map((x) => `${x.status}:${x.name}`)).toEqual(["pass:uno", "fail:dos", "pass:tres", "pass:tests/t.py::test_a", "fail:tests/t.py::test_b"]);
  });

  it("detecta herramientas, ejecutores y archivos de monorepo", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "kern-diag-"));
    fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ scripts: { test: "x", typecheck: "tsc" }, devDependencies: { vitest: "2" } }));
    fs.writeFileSync(path.join(d, "tsconfig.json"), "{}");
    expect((await detectProblemTools(d)).map((t) => t.name)).toEqual(["tsc"]);
    const det = await detectTestCommand(d);
    expect(det.runner).toBe("vitest");
    expect(det.rerun!(["a b", 'c"d'])).toContain('-t "a b|c\\\\\\"d"');
    fs.mkdirSync(path.join(d, "packages/app/src"), { recursive: true }); fs.writeFileSync(path.join(d, "packages/app/src/x.ts"), "");
    expect(await resolveProblemFile(d, "src/x.ts")).toBe(path.join(d, "packages/app/src/x.ts"));
    const e = fs.mkdtempSync(path.join(os.tmpdir(), "kern-diag-"));
    await expect(detectTestCommand(e)).rejects.toThrow(/No sé cómo/);
  });

  it("encuentra TODO y FIXME", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "kern-todo-"));
    fs.writeFileSync(path.join(d, "a.ts"), "// TODO: arreglar esto\nconst x = 1; /* FIXME(dani) revisar */\n// todo en minúscula no cuenta\n");
    const r = await findTodos(d);
    expect(r.items.map((i) => `${i.kind}|${i.line}|${i.text}`)).toEqual(["TODO|1|arreglar esto", "FIXME|2|revisar (dani)"]);
  });

  it("interpreta npm audit", () => {
    const a = parseAudit(JSON.stringify({ metadata: { vulnerabilities: { high: 1, low: 1 } }, vulnerabilities: {
      lodash: { name: "lodash", severity: "high", isDirect: true, range: "<4.17.21", fixAvailable: { name: "lodash", version: "4.17.21", isSemVerMajor: false }, via: [{ title: "Prototype pollution", url: "https://x" }] },
      foo: { name: "foo", severity: "low", isDirect: false, fixAvailable: false, via: ["lodash"] } } }));
    expect(a.vulns.map((v) => v.name)).toEqual(["lodash", "foo"]);
    expect(a.vulns[0]).toMatchObject({ fix: "lodash@4.17.21", direct: true });
    expect(() => parseAudit(JSON.stringify({ error: { summary: "sin lockfile" } }))).toThrow(/sin lockfile/);
  });
});
