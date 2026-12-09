import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("archivos estáticos", () => {
  it("no sale de la carpeta de la app, ni hacia una carpeta hermana con el mismo prefijo", async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "celyn-static-"));
    fs.mkdirSync(path.join(base, "dist"));
    fs.mkdirSync(path.join(base, "dist-otro"));
    fs.writeFileSync(path.join(base, "dist", "index.html"), "<p>app</p>");
    fs.writeFileSync(path.join(base, "dist-otro", "secreto.txt"), "NO");
    process.env.KERN_APP_DIST = path.join(base, "dist");
    const { serveStatic } = await import("./security.js");
    const get = async (p: string) => {
      let body = "";
      const res = { writeHead() {}, end(b: Buffer | string) { body = String(b); } } as never;
      const ok = await serveStatic(p, res);
      return { ok, body };
    };
    expect((await get("/")).body).toBe("<p>app</p>");
    for (const evil of ["/../dist-otro/secreto.txt", "/a/../../dist-otro/secreto.txt", "/..%2Fdist-otro%2Fsecreto.txt"]) {
      expect((await get(evil)).body).not.toContain("NO");
    }
  });
});
