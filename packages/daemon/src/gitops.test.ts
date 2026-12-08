import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as g from "./gitops.js";

let dir = "";
const w = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kern-git-"));
  await g.run(dir, ["init", "-q", "-b", "main"]);
  await g.run(dir, ["config", "core.autocrlf", "false"]); await g.run(dir, ["config", "user.email", "t@t"]); await g.run(dir, ["config", "user.name", "Tester"]);
  w("a.txt", "uno\ndos\ntres\ncuatro\ncinco\nseis\nsiete\nocho\nnueve\ndiez\n");
  await g.run(dir, ["add", "."]); await g.run(dir, ["commit", "-q", "-m", "inicial"]);
});

describe("gitops", () => {
  it("rechaza rutas y nombres peligrosos", () => {
    expect(() => g.safePath("../x")).toThrow();
    expect(() => g.safePath("/etc/passwd")).toThrow();
    expect(() => g.safePath("--force")).toThrow();
    expect(() => g.safeRef("a..b")).toThrow();
    expect(() => g.safeRef("-D")).toThrow();
    expect(g.safePath("src/a.ts")).toBe("src/a.ts");
  });

  it("estado, preparar, deshacer y confirmar", async () => {
    w("a.txt", "UNO\ndos\ntres\ncuatro\ncinco\nseis\nsiete\nocho\nnueve\nDIEZ\n"); w("nuevo.txt", "hola\n");
    let s = await g.status(dir);
    expect(s.files.find((f) => f.path === "a.txt")).toMatchObject({ staged: false, unstaged: true });
    expect(s.files.find((f) => f.path === "nuevo.txt")).toMatchObject({ unstaged: true, y: "?" });
    await g.stage(dir, ["nuevo.txt"]);
    s = await g.status(dir);
    expect(s.files.find((f) => f.path === "nuevo.txt")).toMatchObject({ staged: true });
    await g.unstage(dir, ["nuevo.txt"]);
    expect((await g.status(dir)).files.find((f) => f.path === "nuevo.txt")!.staged).toBe(false);
    await g.stage(dir, ["nuevo.txt"]);
    await expect(g.commit(dir, "  ")).rejects.toThrow(/mensaje/);
    await g.commit(dir, "añade nuevo");
    expect((await g.status(dir)).files.map((f) => f.path)).toEqual(["a.txt"]);
  });

  it("prepara y descarta solo un fragmento", async () => {
    const d = await g.fileDiff(dir, "a.txt", false, false);
    const head = d.slice(0, d.indexOf("@@"));
    const hunks = d.slice(d.indexOf("@@")).split(/^(?=@@)/m);
    expect(hunks.length).toBe(2);
    await g.applyPatch(dir, head + hunks[0], "stage");
    const staged = await g.fileDiff(dir, "a.txt", true, false);
    expect(staged).toContain("+UNO"); expect(staged).not.toContain("+DIEZ");
    await g.applyPatch(dir, head + hunks[1], "discard");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toContain("diez\n");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toContain("UNO");
    await g.commit(dir, "cambia uno");
  });

  it("descarta cambios y archivos sin seguimiento", async () => {
    w("a.txt", "x\n"); w("tmp.txt", "x\n");
    await g.discard(dir, "a.txt", false); await g.discard(dir, "tmp.txt", true);
    expect((await g.status(dir)).files).toEqual([]);
  });

  it("ramas y stash", async () => {
    await g.createBranch(dir, "feature/x");
    expect((await g.branches(dir)).find((b) => b.current)!.name).toBe("feature/x");
    w("s.txt", "s\n"); await g.stage(dir, ["s.txt"]);
    await g.stash(dir, "push", "guardado");
    expect((await g.stash(dir, "list") as string[])[0]).toContain("guardado");
    expect(fs.existsSync(path.join(dir, "s.txt"))).toBe(false);
    await g.stash(dir, "pop");
    expect(fs.existsSync(path.join(dir, "s.txt"))).toBe(true);
    await g.run(dir, ["add", "."]); await g.commit(dir, "s");
    await g.checkout(dir, "main");
    expect((await g.branches(dir)).find((b) => b.current)!.name).toBe("main");
  });

  it("grafo y blame", async () => {
    const rows = await g.graph(dir);
    expect(rows.some((r) => r.subject === "cambia uno" && /^[0-9a-f]+$/.test(r.hash))).toBe(true);
    const bl = await g.blame(dir, "a.txt");
    expect(bl.length).toBe(10);
    expect(bl[0]).toMatchObject({ line: 1, author: "Tester", summary: "cambia uno", text: "UNO" });
    expect(bl[1].summary).toBe("inicial");
  });

  it("detecta y resuelve conflictos", async () => {
    await g.createBranch(dir, "rama-b"); w("a.txt", "desde b\n"); await g.run(dir, ["commit", "-qam", "b"]);
    await g.checkout(dir, "main"); w("a.txt", "desde main\n"); await g.run(dir, ["commit", "-qam", "m"]);
    await g.run(dir, ["merge", "rama-b"]).catch(() => {});
    const s = await g.status(dir);
    expect(s.files.find((f) => f.path === "a.txt")!.conflict).toBe(true);
    await g.resolveConflict(dir, "a.txt", "theirs");
    expect(fs.readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("desde b\n");
    expect((await g.status(dir)).files.find((f) => f.path === "a.txt")!.conflict).toBe(false);
  });

  it("compara dos ramas: lista los archivos distintos y lee cada lado", async () => {
    await g.run(dir, ["checkout", "-q", "-b", "otra"]);
    w("a.txt", "uno\nDOS\ntres\n"); w("solo-otra.txt", "x\n");
    await g.run(dir, ["add", "."]); await g.run(dir, ["commit", "-q", "-m", "cambios"]);
    const files = await g.changedBetween(dir, "main", "otra");
    expect(files.map((f) => `${f.status} ${f.path}`).sort()).toEqual(["A solo-otra.txt", "M a.txt"]);
    expect(await g.showAt(dir, "otra", "a.txt")).toContain("DOS");
    expect(await g.showAt(dir, "main", "solo-otra.txt")).toBe("");
    await expect(g.changedBetween(dir, "-D", "otra")).rejects.toThrow();
    await g.run(dir, ["checkout", "-q", "main"]);
  });
});
