import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { WebSocketServer, WebSocket } from "ws";
import { PtyManager } from "./pty.js";
import { saveLayout, loadLayout, listLayouts } from "./layouts.js";
import { AgentManager, ROLES, MEMORY_FILE } from "./agents.js";

const PORT = Number(process.env.KERN_PORT ?? 7777);
const manager = new PtyManager();
const agents = new AgentManager(manager);
await agents.load();

async function body(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const t = Buffer.concat(chunks).toString();
  return t ? JSON.parse(t) : {};
}

const git = (cwd: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile("git", args, { cwd, maxBuffer: 10_000_000 }, (err, out, errout) => (err ? reject(new Error(errout || String(err))) : resolve(out))),
  );

const resolveFile = (p: string) => path.resolve(p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const send = (code: number, data: unknown) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  try {
    if (url.pathname === "/api/layouts" && req.method === "GET") return send(200, await listLayouts());
    const m = url.pathname.match(/^\/api\/layout\/([^/]+)$/);
    if (m && req.method === "GET") {
      const l = await loadLayout(decodeURIComponent(m[1]));
      return l ? send(200, l) : send(404, { error: "not found" });
    }
    if (m && req.method === "PUT") {
      await saveLayout(decodeURIComponent(m[1]), await body(req));
      return send(200, { ok: true });
    }
    if (url.pathname === "/api/agents" && req.method === "GET") return send(200, { agents: agents.list(), roles: Object.keys(ROLES), memory: MEMORY_FILE });
    if (url.pathname === "/api/agents" && req.method === "POST") {
      try { return send(200, await agents.create(await body(req))); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    const am = url.pathname.match(/^\/api\/agent\/([^/]+)\/(diff|hunk|commit|remove)$/);
    if (am) {
      try {
        const [, aid, op] = am;
        if (op === "diff") return send(200, { diff: await agents.diff(aid) });
        const b = await body(req);
        if (op === "hunk") { await agents.hunk(aid, b.action, b.patch, b.file, !!b.isNew); return send(200, { ok: true }); }
        if (op === "commit") { await agents.commit(aid, b.message); return send(200, { ok: true }); }
        if (op === "remove") { await agents.remove(aid); return send(200, { ok: true }); }
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/git/status") {
      const cwd = resolveFile(url.searchParams.get("cwd") ?? "~");
      try {
        const branch = (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
        const out = await git(cwd, ["status", "--porcelain=v1"]);
        const files = out.split("\n").filter(Boolean).map((l) => ({ status: l.slice(0, 2), path: l.slice(3) }));
        const log = (await git(cwd, ["log", "--oneline", "-n", "10"]).catch(() => "")).split("\n").filter(Boolean);
        return send(200, { branch, files, log });
      } catch (e) {
        return send(400, { error: String((e as Error).message) });
      }
    }
    if (url.pathname === "/api/git/diff") {
      const cwd = resolveFile(url.searchParams.get("cwd") ?? "~");
      const file = url.searchParams.get("path");
      try {
        let diff = await git(cwd, ["diff", "HEAD", ...(file ? ["--", file] : [])]).catch(() => git(cwd, ["diff", ...(file ? ["--", file] : [])]));
        if (!diff && file) diff = await git(cwd, ["diff", "--no-index", "/dev/null", file]).catch((e) => String(e.message));
        return send(200, { diff });
      } catch (e) {
        return send(400, { error: String((e as Error).message) });
      }
    }
    if (url.pathname === "/api/file") {
      const file = resolveFile(url.searchParams.get("path") ?? "");
      if (req.method === "GET") {
        try {
          return send(200, { content: await fs.readFile(file, "utf8") });
        } catch {
          return send(404, { error: "not found" });
        }
      }
      if (req.method === "PUT") {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, (await body(req)).content ?? "");
        return send(200, { ok: true });
      }
    }
    send(404, { error: "not found" });
  } catch (e) {
    send(500, { error: String(e) });
  }
});

const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws: WebSocket) => {
  const attached = new Map<string, () => void>();
  const sendJson = (o: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(o));

  const attach = (id: string) => {
    const s = manager.get(id);
    if (!s || attached.has(id)) return;
    const l = (ev: any) => sendJson({ ...ev, id });
    s.listeners.add(l);
    attached.set(id, () => s.listeners.delete(l));
  };

  ws.on("message", (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (msg.type) {
      case "create": {
        const existed = manager.get(msg.id);
        manager.create(msg.id, msg.cols, msg.rows, msg.cwd);
        const s = manager.get(msg.id)!;
        sendJson({ type: "ready", id: msg.id, replay: existed ? s.buffer : "", existed: !!existed });
        if (existed) manager.resize(msg.id, msg.cols, msg.rows);
        attach(msg.id);
        break;
      }
      case "input":
        manager.write(msg.id, msg.data);
        break;
      case "resize":
        manager.resize(msg.id, msg.cols, msg.rows);
        break;
      case "kill":
        attached.get(msg.id)?.();
        attached.delete(msg.id);
        manager.kill(msg.id);
        break;
    }
  });
  ws.on("close", () => attached.forEach((d) => d()));
});

server.listen(PORT, "127.0.0.1", () => console.log(`kern daemon on :${PORT}`));
process.on("SIGINT", () => process.exit(0));
