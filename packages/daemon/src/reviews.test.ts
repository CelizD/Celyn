import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// Aislamiento: sin esto, "no escribe sin token" consultaba el ~/.kern real y, en Windows, el llavero del SO (powershell.exe, lento en frío).
await vi.hoisted(async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path"), crypto = await import("node:crypto");
  process.env.KERN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "kern-rev-"));
  process.env.KERN_VAULT_KEY = crypto.randomBytes(32).toString("base64");
});
import http from "node:http";
import type { AddressInfo } from "node:net";
import { reviewDetail, postComment, submitReview, withHeader } from "./reviews.js";

const calls: { method: string; url: string; body: any; auth: string; pt: string }[] = [];
let srv: http.Server;

beforeAll(async () => {
  srv = http.createServer((req, res) => {
    let t = ""; req.on("data", (c) => (t += c));
    req.on("end", () => {
      calls.push({ method: req.method!, url: req.url!, body: t ? JSON.parse(t) : null, auth: String(req.headers.authorization ?? ""), pt: String(req.headers["private-token"] ?? "") });
      const u = req.url!; const j = (o: unknown, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.method === "POST") return j({ id: 1 }, 201);
      if (u === "/repos/o/r/pulls/7") return j({ title: "Arregla", body: "texto", user: { login: "ana" }, state: "open", merged: false, draft: false, head: { ref: "fix", sha: "abc123" }, base: { ref: "main" }, html_url: "http://x/pr/7" });
      if (u.startsWith("/repos/o/r/pulls/7/files")) return j([{ filename: "a.ts", status: "modified", additions: 2, deletions: 1, patch: "@@ -1 +1,2 @@\n-a\n+b\n+c" }]);
      if (u.startsWith("/repos/o/r/issues/7/comments")) return j([{ id: 1, user: { login: "bob" }, body: "general", created_at: "2026-01-02T00:00:00Z" }]);
      if (u.startsWith("/repos/o/r/pulls/7/comments")) return j([{ id: 2, user: { login: "cy" }, body: "en línea", created_at: "2026-01-01T00:00:00Z", path: "a.ts", line: 2 }]);
      if (u === "/api/v4/projects/g%2Fp/merge_requests/3") return j({ title: "MR", description: "d", author: { username: "lu" }, state: "opened", draft: true, source_branch: "f", target_branch: "main", web_url: "http://x/mr/3", diff_refs: { head_sha: "h", base_sha: "b", start_sha: "s" } });
      if (u === "/api/v4/projects/g%2Fp/merge_requests/3/changes") return j({ changes: [{ new_path: "n.py", old_path: "o.py", renamed_file: true, diff: "@@ -1 +1 @@\n-x\n+y\n" }] });
      if (u.startsWith("/api/v4/projects/g%2Fp/merge_requests/3/notes")) return j([{ id: 9, system: true, body: "cambió" }, { id: 10, system: false, author: { username: "mo" }, body: "hola", created_at: "2026-01-03", position: { new_path: "n.py", new_line: 1 } }]);
      j({ message: "no" }, 404);
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as AddressInfo).port;
  process.env.KERN_GITHUB_API = `http://127.0.0.1:${port}`;
  process.env.KERN_GITLAB_API = `http://127.0.0.1:${port}`;
  process.env.GITHUB_TOKEN = "ghp-test"; process.env.GITLAB_TOKEN = "glpat-test";
});
afterAll(() => { srv.close(); delete process.env.KERN_GITHUB_API; delete process.env.KERN_GITLAB_API; delete process.env.GITHUB_TOKEN; delete process.env.GITLAB_TOKEN; });

describe("revisión de PR y MR", () => {
  it("normaliza un PR de GitHub: archivos, comentarios ordenados y commit", async () => {
    const d = await reviewDetail("github", "o/r", 7);
    expect(d).toMatchObject({ title: "Arregla", author: "ana", state: "open", head: "fix", base: "main", refs: { sha: "abc123" } });
    expect(d.files[0]).toMatchObject({ path: "a.ts", additions: 2, deletions: 1 });
    expect(d.comments.map((c) => `${c.author}:${c.path ?? "-"}:${c.line ?? "-"}`)).toEqual(["cy:a.ts:2", "bob:-:-"]);
    expect(calls[0].auth).toBe("Bearer ghp-test");
  });

  it("normaliza un MR de GitLab: renombrado, cabecera del diff, sin notas del sistema", async () => {
    const d = await reviewDetail("gitlab", "g/p", 3);
    expect(d).toMatchObject({ title: "MR", draft: true, refs: { sha: "h", baseSha: "b", startSha: "s" } });
    expect(d.files[0]).toMatchObject({ path: "n.py", oldPath: "o.py", status: "renamed", additions: 1, deletions: 1 });
    expect(withHeader(d.files[0]).startsWith("--- a/o.py\n+++ b/n.py\n@@")).toBe(true);
    expect(d.comments).toEqual([{ id: "n10", author: "mo", body: "hola", createdAt: "2026-01-03", path: "n.py", line: 1 }]);
    expect(calls.at(-1)!.pt).toBe("glpat-test");
  });

  it("publica comentarios generales y en línea con el formato de cada plataforma", async () => {
    calls.length = 0;
    await postComment("github", "o/r", 7, " hola ");
    await postComment("github", "o/r", 7, "ojo aquí", { path: "a.ts", line: 2, sha: "abc123" });
    await postComment("gitlab", "g/p", 3, "en línea", { path: "n.py", line: 1, sha: "h", baseSha: "b", startSha: "s" });
    expect(calls[0]).toMatchObject({ method: "POST", url: "/repos/o/r/issues/7/comments", body: { body: "hola" } });
    expect(calls[1].body).toEqual({ body: "ojo aquí", commit_id: "abc123", path: "a.ts", line: 2, side: "RIGHT" });
    expect(calls[2].url).toBe("/api/v4/projects/g%2Fp/merge_requests/3/discussions");
    expect(calls[2].body.position).toMatchObject({ new_path: "n.py", new_line: 1, head_sha: "h", base_sha: "b", start_sha: "s" });
  });

  it("envía revisiones y valida lo que no tiene sentido", async () => {
    calls.length = 0;
    await submitReview("github", "o/r", 7, "APPROVE");
    await submitReview("github", "o/r", 7, "REQUEST_CHANGES", "falta un test");
    await submitReview("gitlab", "g/p", 3, "APPROVE", "bien");
    expect(calls[0]).toMatchObject({ url: "/repos/o/r/pulls/7/reviews", body: { event: "APPROVE" } });
    expect(calls[1].body).toEqual({ event: "REQUEST_CHANGES", body: "falta un test" });
    expect(calls[2].url).toBe("/api/v4/projects/g%2Fp/merge_requests/3/approve");
    expect(calls[3].url).toBe("/api/v4/projects/g%2Fp/merge_requests/3/notes");
    await expect(submitReview("github", "o/r", 7, "REQUEST_CHANGES", "")).rejects.toThrow(/comentario/);
    await expect(submitReview("gitlab", "g/p", 3, "REQUEST_CHANGES", "x")).rejects.toThrow(/solo permite aprobar/);
    await expect(postComment("github", "o/r", 7, "   ")).rejects.toThrow(/Escribe/);
    await expect(reviewDetail("github", "../etc", 1)).rejects.toThrow(/no válido/);
    await expect(reviewDetail("svn", "o/r", 1)).rejects.toThrow(/Proveedor/);
    await expect(reviewDetail("github", "o/r", 0)).rejects.toThrow(/Número/);
  });

  it("no escribe sin token", async () => {
    const tok = process.env.GITLAB_TOKEN; process.env.GITLAB_TOKEN = "";
    try { await expect(postComment("gitlab", "g/p", 3, "x")).rejects.toThrow(/conectar tu cuenta/); } finally { process.env.GITLAB_TOKEN = tok; }
  });
});
