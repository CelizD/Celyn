import { envv, scrubEnv } from "./env.js";
import { collectImports } from "./imports.js";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import fs from "node:fs/promises";
import { atomicPrivateWrite, atomicUserWrite, locked, readJsonFile } from "./atomic.js";
import os from "node:os";
import path from "node:path";
import * as gitops from "./gitops.js";
import { liveCwd, resolveTerminalPath } from "./termlinks.js";
import { reviewDetail, postComment, submitReview, withHeader } from "./reviews.js";
import { Remote } from "./remote.js";
import { startDebug, debugState, debugCommand, stopAllDebug } from "./debugger.js";
import { runProblems, runTests, findTodos, runAudit, formatFile } from "./diagnostics.js";
import { WebSocketServer, WebSocket } from "ws";
import { createShutdown } from "./shutdown.js";
import { limits, InputError, RateLimit, readJson, validateHttp, validateStructure, parseJson, terminalMessage } from "./limits.js";
import { PtyManager } from "./pty.js";
import { licenseStatus, activateKey, removeKey } from "./license.js";
import { makeBackup, listBackups, restoreBackup } from "./backup.js";
import { addTime, report } from "./timelog.js";
import { loadTasks, saveTasks, summaryText } from "./tasks.js";
import { saveLayout, loadLayout, listLayouts, KERN_HOME } from "./layouts.js";
import { AgentManager, ROLES, MEMORY_FILE, run } from "./agents.js";
import { httpRequest, dockerPs, dockerLogs, dockerAction, sqlQuery, loadHooks, HOOKS_FILE } from "./tools.js";
import YAML from "yaml";
import { listDir, detectChecks, runCheck, readEnvFile } from "./project.js";
import { searchFiles, replaceFiles, undoReplace } from "./search.js";
import { readLog } from "./logs.js";
import { oauthStart, oauthPoll } from "./oauth.js";
import { createShare, getShare, revokeShare, listShares, subscribeShare, endTerminalShares, MAX_SHARES } from "./share.js";
import { listSessions, searchHistory, exportSession, clearHistory, purgeHistory } from "./history.js";
import { getSettings, updateSettings } from "./settings.js";
import { makeStreamRedactor, redact as redactText } from "./redact.js";
import { vaultStatus, setSecret, dbConnectionNames, dbConnectionUrl, githubOverview, gitlabOverview, connections, linearIssues, notify } from "./integrations.js";
import { TOKEN, HOST, TLS_CERT, TLS_KEY, TLS_HOST, TLS_ENABLED, isSecureRequest, authed, setCookie, validToken, validLocalQueryToken, assertSafeBind, cookieToken, sessionValid, touchSession, createInvite, consumeInvite, sameOrigin, hostAllowed, blocked, recordFail, SECURITY_HEADERS, audit, flushAudit, readAudit, verifyAudit, auditStatus, AUDIT_FILE, APP_DIST, serveStatic, listPlugins, servePlugin, PLUGINS_DIR } from "./security.js";

assertSafeBind(HOST, TOKEN, TLS_CERT, TLS_KEY, TLS_HOST);
const tlsOptions = TLS_ENABLED ? { cert: await fs.readFile(TLS_CERT), key: await fs.readFile(TLS_KEY), minVersion: "TLSv1.2" as const } : null; // fail closed before starting agents or listening
const desktopProof = envv("DESKTOP_PROOF") ?? "";
scrubEnv("DESKTOP_PROOF");
scrubEnv("TOKEN"); // do not propagate owner credentials to child terminals
const PORT = Number(envv("PORT") ?? 7777);
// red de seguridad: un fallo suelto en una tarea de fondo no debe llevarse por delante todas las terminales
process.on("unhandledRejection", (e) => { const error = String((e as Error)?.message ?? e).slice(0, 300); console.error("[kern] error no controlado:", error); void audit("error.unhandled", { error }); });
const manager = new PtyManager();
const agents = new AgentManager(manager);
await agents.load();

const bodies = new WeakMap<http.IncomingMessage, unknown>();
async function body(req: http.IncomingMessage): Promise<any> { return bodies.get(req) ?? {}; }
const httpRate = new RateLimit(limits.httpRate);
let activeRequests = 0;

const clients = new Set<WebSocket>();
function sendBounded(ws: WebSocket, o: unknown) {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > 512 * 1024) { ws.terminate(); return; }
  ws.send(JSON.stringify(o));
}
const broadcast = (o: unknown) => clients.forEach(c => sendBounded(c, o));
const remote = new Remote({ manager, agents, broadcast });
remote.load().catch((e) => console.error("[kern] acceso desde el celular:", (e as Error).message));

const resolveFile = (p: string) => path.resolve(p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

const handleRequest: http.RequestListener = async (req, res) => {
  let url: URL;
  try { url = new URL(req.url ?? "/", "http://x"); } catch { res.writeHead(400); res.end(); return; }
  const send = (code: number, data: unknown) => {
    if (res.headersSent) return void res.destroy(); // ya iba una respuesta a medias
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const ip = req.socket.remoteAddress ?? "";
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (url.pathname.startsWith("/s/") || url.pathname.startsWith("/api/") || url.searchParams.has("token") || url.searchParams.has("invite")) res.setHeader("cache-control", "no-store");
  if (isSecureRequest(req)) res.setHeader("strict-transport-security", "max-age=31536000");
  if ((req.url?.length ?? 0) > 8192) return send(414, { error: "URL demasiado larga" });
  if (activeRequests >= limits.requests || (url.pathname.startsWith("/api/") && !httpRate.take())) {
    res.setHeader("connection", "close"); res.setHeader("retry-after", "1"); req.resume();
    return send(429, { error: "Límite de solicitudes" });
  }
  activeRequests++;
  try {
  if (!hostAllowed(req) || !sameOrigin(req)) {
    audit("origin.blocked", { path: url.pathname.startsWith("/s/") ? "/s/[redacted]" : url.pathname, origin: String(req.headers.origin ?? ""), host: String(req.headers.host ?? "") }, ip);
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    return void res.end("Celyn: petición de otro origen rechazada.");
  }
  if (req.method === "GET" && url.pathname === "/api/desktop-proof") {
    const nonce = url.searchParams.get("nonce") ?? "";
    if (!desktopProof || !/^[0-9a-f]{64}$/.test(nonce)) return send(404, { error: "not found" });
    res.writeHead(200, { "content-type": "text/plain" });
    return void res.end(crypto.createHmac("sha256", desktopProof).update(nonce).digest("hex"));
  }
  try {
    // enlaces de solo lectura: la página y sus recursos estáticos son públicos; lo sensible (el ws) exige el token del enlace
    const shareMatch = req.method === "GET" && url.pathname.match(/^\/s\/([\w-]+)$/);
    if (shareMatch) {
      if (!TOKEN) return send(403, { error: "El visor requiere autenticación del propietario" });
      if (!getShare(shareMatch[1])) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); return void res.end("Este enlace ha caducado o no existe."); }
      audit("share.view", {}, ip);
      if (await serveStatic("/share.html", res)) return;
    }
    const publicAsset = req.method === "GET" && (url.pathname.startsWith("/assets/") || url.pathname === "/favicon.svg");
    if (!publicAsset && blocked(ip)) {
      res.writeHead(429, { "content-type": "text/plain; charset=utf-8", "retry-after": "300" });
      return void res.end("Celyn: demasiados intentos fallidos. Espera unos minutos.");
    }
    // Only the root navigation can exchange an invitation for a session.
    if (TOKEN && req.method === "GET" && url.pathname === "/" && url.searchParams.has("invite")) {
      if (!consumeInvite(url.searchParams.get("invite") ?? "")) {
        recordFail(ip); audit("auth.invite.denied", {}, ip);
        return send(401, { error: "Invitación inválida o caducada" });
      }
      setCookie(res);
      res.writeHead(302, { location: "/", "cache-control": "no-store" });
      return void res.end();
    }
    if (!publicAsset && !authed(req, url)) {
      recordFail(ip);
      audit("auth.fail", { path: url.pathname }, ip);
      res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      return void res.end("Celyn: autenticación requerida. Usa una invitación HTTPS, Bearer o el acceso local.");
    }
    if (!publicAsset && req.method === "GET" && !url.pathname.startsWith("/api/") && (validLocalQueryToken(req, url) || (url.pathname === "/" && !sessionValid(cookieToken(req)) && validToken(String(req.headers.authorization ?? "").replace(/^Bearer /, ""))))) {
      setCookie(res);
      if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
        url.searchParams.delete("token");
        res.writeHead(302, { location: url.pathname + (url.search || ""), "set-cookie": res.getHeader("set-cookie") as string });
        return void res.end();
      }
    }
    if (url.pathname.startsWith("/api/") && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method ?? "")) {
      const value = await readJson(req);
      validateHttp(url.pathname, value);
      bodies.set(req, value);
    }
    if (url.pathname.startsWith("/api/") && req.method !== "GET" && req.method !== "OPTIONS") audit("api." + req.method, { path: url.pathname, client: req.headers["x-kern-client"] }, ip);
    if (url.pathname === "/api/audit") return send(200, { file: AUDIT_FILE, status: auditStatus(), integrity: await verifyAudit(), events: await readAudit(Number(url.searchParams.get("n") ?? 200)) });
    if (url.pathname === "/api/plugins") return send(200, { plugins: await listPlugins(), dir: PLUGINS_DIR });
    if (url.pathname.startsWith("/plugins/")) { if (await servePlugin(url.pathname.slice(9), res)) return; return send(404, { error: "not found" }); }
    if (url.pathname === "/api/lan" && (req.method === "GET" || req.method === "POST")) {
      const open = TLS_ENABLED && !!TLS_HOST && !["127.0.0.1", "localhost", "::1", "[::1]"].includes(HOST);
      const q = TOKEN && open && req.method === "POST" ? `/?invite=${encodeURIComponent(createInvite())}` : "/";
      return send(200, { reachable: open, host: HOST, auth: !!TOKEN, urls: open ? [`https://${TLS_HOST}:${PORT}${q}`] : [] });
    }
    if (url.pathname === "/api/remote") {
      if (req.method === "POST") {
        const b = await body(req), id = String(b.id ?? "");
        try {
          if (b.action === "enable") await remote.enable(b.relay);
          else if (b.action === "disable") await remote.disable();
          else if (b.action === "pair") return send(200, await remote.pair());
          else if (b.action === "approve") await remote.approve(id);
          else if (b.action === "reject") remote.reject(id);
          else if (b.action === "revoke") await remote.revoke(id);
          else return send(400, { error: "Acción desconocida" });
        } catch (e) { return send(e instanceof InputError ? e.status : 400, { error: String((e as Error).message) }); }
      }
      return send(200, remote.status());
    }
    if (url.pathname === "/api/share" && req.method === "POST") {
      if (!TOKEN) return send(403, { error: "Configura autenticación antes de compartir" });
      const b = await body(req);
      if (!b || typeof b.id !== "string" || !Number.isInteger(b.minutes) || b.minutes < 1 || b.minutes > 1440 || (b.redact !== undefined && typeof b.redact !== "boolean")) return send(400, { error: "Solicitud de enlace inválida" });
      const terminal = manager.get(b.id);
      if (!terminal || terminal.exited) return send(404, { error: "Esa terminal no está activa" });
      if (listShares().length >= MAX_SHARES) return send(429, { error: "Límite de enlaces alcanzado" });
      const s = createShare(b.id, b.minutes, b.redact !== false);
      audit("share.create", { id: s.id, shareId: s.shareId, expires: new Date(s.expires).toISOString() }, ip);
      return send(200, { path: `/s/${s.token}`, shareId: s.shareId, expires: s.expires });
    }
    if (url.pathname === "/api/share" && req.method === "GET") return send(200, { shares: listShares() });
    if (url.pathname === "/api/share/revoke" && req.method === "POST") {
      const b = await body(req);
      if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).some(k => k !== "token" && k !== "shareId") || ("token" in b && "shareId" in b)) return send(400, { error: "Revocación inválida" });
      const id = b.shareId ?? b.token;
      if (Object.keys(b).length && (typeof id !== "string" || !id)) return send(400, { error: "Identificador inválido" });
      audit("share.revoke", { all: id === undefined }, ip);
      return send(200, { ok: revokeShare(id) });
    }
    if (url.pathname === "/api/info") return send(200, { clients: clients.size, auth: !!TOKEN });
    if (url.pathname === "/api/layouts" && req.method === "GET") return send(200, await listLayouts());
    const m = url.pathname.match(/^\/api\/layout\/([^/]+)$/);
    if (m && req.method === "GET") {
      const l = await loadLayout(decodeURIComponent(m[1]));
      return l ? send(200, l) : send(404, { error: "not found" });
    }
    if (m && req.method === "PUT") {
      const lname = decodeURIComponent(m[1]);
      await saveLayout(lname, await body(req));
      broadcast({ type: "command", action: "layout-updated", name: lname, from: req.headers["x-kern-client"] ?? "" });
      return send(200, { ok: true });
    }
    if (url.pathname === "/api/agents/chain" && req.method === "POST") {
      const b = await body(req);
      chains = (Array.isArray(b.links) ? b.links : []).filter((l: unknown) => Array.isArray(l) && l.length === 2).map((l: string[]) => [String(l[0]), String(l[1])] as [string, string]);
      const text = JSON.stringify(chains);
      await locked(CHAINS, () => atomicPrivateWrite(CHAINS, text));
      return send(200, { ok: true, links: chains.length });
    }
    if (url.pathname === "/api/agents" && req.method === "GET") return send(200, { agents: agents.list(), roles: Object.keys(ROLES), memory: MEMORY_FILE });
    if (url.pathname === "/api/agents" && req.method === "POST") {
      try { return send(200, await agents.create(await body(req))); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    const am = url.pathname.match(/^\/api\/agent\/([^/]+)\/(diff|hunk|commit|remove|replay)$/);
    if (am) {
      try {
        const [, aid, op] = am;
        if (op === "diff") return send(200, { diff: await agents.diff(aid) });
        if (op === "replay") return send(200, { events: await agents.replay(aid) });
        const b = await body(req);
        if (op === "hunk") { await agents.hunk(aid, b.action, b.patch, b.file, !!b.isNew); return send(200, { ok: true }); }
        if (op === "commit") { await agents.commit(aid, b.message); return send(200, { ok: true }); }
        if (op === "remove") { await agents.remove(aid); return send(200, { ok: true }); }
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/http" && req.method === "POST") {
      try { return send(200, await httpRequest(await body(req))); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/sql" && req.method === "POST") {
      try { const b = await body(req); const db = String(b.db ?? "").trim(); return send(200, await sqlQuery(db.startsWith("@") ? await dbConnectionUrl(db.slice(1)) : db, b.query)); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname.startsWith("/api/docker/")) {
      try {
        if (url.pathname === "/api/docker/ps") return send(200, { containers: await dockerPs() });
        if (url.pathname === "/api/docker/logs") return send(200, { logs: await dockerLogs(url.searchParams.get("id") ?? "", 300) });
        if (url.pathname === "/api/docker/action") { const b = await body(req); await dockerAction(b.id, b.action); return send(200, { ok: true }); }
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/sql/connections") return send(200, { names: await dbConnectionNames() });
    if (url.pathname === "/api/oauth/start" && req.method === "POST") {
      try { const b = await body(req); const r = await oauthStart(b.provider === "gitlab" ? "gitlab" : "github"); audit("oauth.start", { provider: b.provider }, ip); return send(200, r); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/oauth/poll" && req.method === "POST") {
      try { const b = await body(req); const r = await oauthPoll(String(b.id)); if (r.status === "ok") audit("oauth.ok", {}, ip); return send(200, r); }
      catch (e) { return send(200, { status: "error", message: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/secrets") {
      if (req.method === "PUT") { const b = await body(req); try { if (!b || typeof b.key !== "string" || typeof b.value !== "string") return send(400, { error: "Solicitud inválida" }); await setSecret(b.key, b.value); audit("secret.set", { key: b.key, cleared: !b.value }, ip); return send(200, { ok: true }); } catch (e) { return send(400, { error: String((e as Error).message) }); } }
      return send(200, await vaultStatus()); // nunca se devuelven los valores
    }
    if (url.pathname === "/api/github") {
      try { return send(200, await githubOverview({ repo: url.searchParams.get("repo") ?? "", cwd: url.searchParams.get("cwd") ?? "" })); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/gitlab") {
      try { return send(200, await gitlabOverview({ repo: url.searchParams.get("repo") ?? "", cwd: url.searchParams.get("cwd") ?? "" })); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname.startsWith("/api/review")) {
      try {
        if (url.pathname === "/api/review") {
          const d = await reviewDetail(String(url.searchParams.get("provider") ?? ""), String(url.searchParams.get("repo") ?? ""), Number(url.searchParams.get("number")));
          return send(200, { ...d, files: d.files.map((f) => ({ ...f, patch: withHeader(f) })) });
        }
        const b = await body(req);
        if (url.pathname === "/api/review/comment" && req.method === "POST") {
          audit("review.comment", { provider: b.provider, repo: b.repo, number: b.number, inline: !!b.path }, ip);
          return send(200, await postComment(String(b.provider), String(b.repo), Number(b.number), String(b.body ?? ""), b.path ? { path: String(b.path), line: Number(b.line), sha: b.sha, baseSha: b.baseSha, startSha: b.startSha } : undefined));
        }
        if (url.pathname === "/api/review/submit" && req.method === "POST") {
          audit("review.submit", { provider: b.provider, repo: b.repo, number: b.number, event: b.event }, ip);
          return send(200, await submitReview(String(b.provider), String(b.repo), Number(b.number), String(b.event), String(b.body ?? "")));
        }
        return send(404, { error: "operación de revisión desconocida" });
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/connections") return send(200, await connections());
    if (url.pathname === "/api/linear") {
      try { return send(200, await linearIssues()); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/notify" && req.method === "POST") {
      try { const sent = await notify(String((await body(req)).text ?? "")); return send(200, { sent }); } catch (e) { return send(400, { error: "No se pudo enviar: " + String((e as Error).message) }); }
    }
    if (url.pathname === "/api/fs/list") {
      try { return send(200, await listDir(url.searchParams.get("path") ?? "~")); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/settings") {
      if (req.method === "PUT") { const s = await updateSettings(await body(req)); audit("settings", s as any, ip); purgeHistory(s.historyDays).catch(() => {}); return send(200, s); }
      return send(200, getSettings());
    }
    if (url.pathname === "/api/search" && req.method === "POST") {
      try { const b = await body(req); return send(200, await searchFiles(String(b.cwd ?? "~"), String(b.q ?? ""), { regex: !!b.regex, caseSensitive: !!b.caseSensitive, include: b.include, max: b.max })); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/replace" && req.method === "POST") {
      try {
        const b = await body(req);
        const r = await replaceFiles(String(b.cwd ?? "~"), String(b.q ?? ""), String(b.replace ?? ""), { regex: !!b.regex, caseSensitive: !!b.caseSensitive }, Array.isArray(b.files) ? b.files.map(String) : []);
        audit("replace", { cwd: b.cwd, q: String(b.q).slice(0, 80), files: r.changed, replacements: r.replacements }, ip);
        return send(200, r);
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/replace/undo" && req.method === "POST") {
      try { const r = await undoReplace(); audit("replace.undo", r as any, ip); return send(200, r); } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/logs/read") {
      try { return send(200, await readLog(url.searchParams.get("path") ?? "", Number(url.searchParams.get("offset") ?? -1))); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname.startsWith("/api/debug/")) {
      try {
        const op = url.pathname.slice("/api/debug/".length);
        if (op === "state") return send(200, debugState(String(url.searchParams.get("id") ?? "")));
        const b = await body(req);
        if (op === "start") {
          audit("debug.start", { script: String(b.script ?? "").slice(0, 200), cwd: b.cwd }, ip);
          return send(200, await startDebug(String(b.id ?? ""), String(b.script ?? ""), String(b.cwd ?? "~"), Array.isArray(b.args) ? b.args.map(String) : [], Array.isArray(b.breakpoints) ? b.breakpoints : []));
        }
        if (op === "cmd") return send(200, await debugCommand(String(b.id ?? ""), String(b.action ?? ""), b));
        return send(404, { error: "operación de depuración desconocida" });
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/terminal/resolve") {
      const s = manager.get(String(url.searchParams.get("id") ?? ""));
      if (!s) return send(404, { error: "La sesión ya no existe" });
      const bases = [await liveCwd(s.proc.pid, s.cwd)];
      if (s.cwd && !bases.includes(s.cwd)) bases.push(s.cwd);
      const found = await resolveTerminalPath(bases, String(url.searchParams.get("path") ?? ""));
      return send(200, { path: found });
    }
    if (url.pathname === "/api/problems" && req.method === "POST") {
      try { const b = await body(req); audit("problems", { cwd: b.cwd }, ip); return send(200, await runProblems(String(b.cwd ?? "~"))); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/tests" && req.method === "POST") {
      try {
        const b = await body(req);
        audit("tests", { cwd: b.cwd, coverage: !!b.coverage, only: Array.isArray(b.only) ? b.only.length : 0 }, ip);
        return send(200, await runTests(String(b.cwd ?? "~"), { coverage: !!b.coverage, only: Array.isArray(b.only) ? b.only.map(String) : undefined }));
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/license" && req.method === "GET") return send(200, await licenseStatus());
    if (url.pathname === "/api/license" && req.method === "POST") {
      try { const b = await body(req); const info = await activateKey(String(b.key ?? "")); audit("license.activate", { id: info.id }, ip); return send(200, await licenseStatus()); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/license/remove" && req.method === "POST") { await removeKey(); audit("license.remove", {}, ip); return send(200, await licenseStatus()); }
    if (url.pathname === "/api/backups") {
      try {
        if (req.method === "POST") { const r = await makeBackup({ force: true }); audit("backup.make", { files: r.files }, ip); return send(200, r); }
        return send(200, { backups: await listBackups() });
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/backups/restore" && req.method === "POST") {
      try { const b = await body(req); const r = await restoreBackup(String(b.name ?? "")); audit("backup.restore", { name: b.name }, ip); return send(200, r); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/tasks") {
      const dir = resolveFile(url.searchParams.get("dir") ?? "~");
      if (req.method === "PUT") { const b = await body(req); return send(200, { tasks: await saveTasks(dir, b.tasks) }); }
      return send(200, { tasks: await loadTasks(dir) });
    }
    if (url.pathname === "/api/time") {
      try {
        let dir = resolveFile(url.searchParams.get("dir") ?? "~");
        if (req.method === "POST") { const b = await body(req); dir = resolveFile(String(b.dir ?? "~")); await addTime(dir, b.secs); }
        return send(200, await report(dir, 7));
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/summary") {
      const dir = resolveFile(url.searchParams.get("dir") ?? "~");
      try {
        const st = await gitops.status(dir).catch(() => null);
        const todos = await findTodos(dir).then((r) => r.items.length).catch(() => 0);
        const tasks = (await loadTasks(dir)).filter((t) => !t.done).length;
        const root = st?.root ?? dir;
        return send(200, { text: summaryText(path.basename(root) || "el proyecto", { branch: st?.branch ?? "", ahead: st?.ahead ?? 0, behind: st?.behind ?? 0, changes: st?.files.length ?? 0, todos, tasks }) });
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/todos") {
      try { return send(200, await findTodos(url.searchParams.get("cwd") ?? "~")); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/audit-deps" && req.method === "POST") {
      try { const b = await body(req); audit("audit-deps", { cwd: b.cwd }, ip); return send(200, await runAudit(String(b.cwd ?? "~"))); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/format" && req.method === "POST") {
      try { const b = await body(req); return send(200, await formatFile(resolveFile(String(b.path ?? "")))); }
      catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/project/detect") return send(200, { checks: await detectChecks(url.searchParams.get("cwd") ?? "~") });
    if (url.pathname === "/api/run" && req.method === "POST") {
      const b = await body(req);
      audit("run", { cwd: b.cwd, command: String(b.command ?? "").slice(0, 300) }, ip);
      return send(200, await runCheck(String(b.cwd ?? "~"), String(b.command ?? ""), Math.min(Number(b.timeout) || 120_000, 600_000)));
    }
    if (url.pathname.startsWith("/api/history/")) {
      try {
        if (url.pathname === "/api/history/sessions") return send(200, { sessions: await listSessions() });
        if (url.pathname === "/api/history/search") return send(200, { hits: await searchHistory(url.searchParams.get("q") ?? "", 150) });
        if (url.pathname === "/api/history/export") {
          const f0 = url.searchParams.get("format"); const fmt = f0 === "json" ? "json" : f0 === "md" ? "md" : "txt";
          const id = url.searchParams.get("id") ?? "";
          const text = await exportSession(id, fmt);
          res.writeHead(200, { "content-type": fmt === "json" ? "application/json" : fmt === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8", "content-disposition": `attachment; filename="kern-${id}.${fmt}"` });
          return void res.end(text);
        }
        if (url.pathname === "/api/history/clear" && req.method === "POST") { const b = await body(req); const n = await clearHistory(b.id); audit("history.clear", { id: b.id ?? "all", files: n }, ip); return send(200, { removed: n }); }
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    if (url.pathname === "/api/macros") {
      const f = path.join(KERN_HOME, "macros.json");
      if (req.method === "PUT") { const b = await body(req); await locked(f, () => atomicPrivateWrite(f, JSON.stringify(b, null, 2))); return send(200, { ok: true }); }
      return send(200, await readJsonFile(f, {}));
    }
    if (url.pathname === "/api/hooks") {
      if (req.method === "PUT") { const b = await body(req); if (!Array.isArray(b)) return send(400, { error: "Los hooks deben ser una lista" }); await locked(HOOKS_FILE, () => atomicPrivateWrite(HOOKS_FILE, JSON.stringify(b, null, 2))); return send(200, { ok: true }); }
      return send(200, { hooks: await loadHooks(), file: HOOKS_FILE });
    }
    // Layouts as code: JSON or YAML text -> saved layout
    if (url.pathname === "/api/layout-code" && req.method === "POST") {
      const b = await body(req);
      try {
        const spec = (b.format === "json" ? parseJson(b.text) : validateStructure(YAML.parse(b.text, { maxAliasCount: 0 }))) as any;
        const panels = (spec.panels ?? []).map((p: any, i: number) => ({
          id: p.id ?? `p${i}-${Math.random().toString(36).slice(2, 6)}`, type: p.type, title: p.title ?? p.type,
          x: p.x ?? i * 40, y: p.y ?? i * 40, w: p.w ?? 560, h: p.h ?? 380, props: p.props ?? {},
        }));
        const name = b.name ?? spec.name ?? "default";
        await saveLayout(name, { panels, view: spec.view ?? { x: 40, y: 40, zoom: 1 } });
        if (b.apply) broadcast({ type: "command", action: "layout", name });
        return send(200, { ok: true, name, panels: panels.length });
      } catch (e) { return send(400, { error: String((e as Error).message) }); }
    }
    // Remote commands for the CLI -> connected UIs
    if (url.pathname === "/api/command" && req.method === "POST") {
      broadcast({ ...(await body(req)), type: "command" });
      return send(200, { ok: true, clients: clients.size });
    }
    if (url.pathname.startsWith("/api/git/")) {
      const op = url.pathname.slice("/api/git/".length);
      try {
        const q = req.method === "POST" ? await body(req) : Object.fromEntries(url.searchParams);
        const cwd = resolveFile(String(q.cwd ?? "~"));
        const paths: string[] = Array.isArray(q.paths) ? q.paths : q.path ? [q.path] : [];
        switch (op) {
          case "status": return send(200, await gitops.status(cwd));
          case "diff": {
            if (q.path) return send(200, { diff: await gitops.fileDiff(cwd, String(q.path), q.staged === true || q.staged === "1", q.untracked === true || q.untracked === "1") });
            const diff = await gitops.run(cwd, ["diff", "HEAD"]).catch(() => gitops.run(cwd, ["diff"]));
            return send(200, { diff });
          }
          case "stage": await gitops.stage(cwd, paths); return send(200, { ok: true });
          case "unstage": await gitops.unstage(cwd, paths); return send(200, { ok: true });
          case "discard": await gitops.discard(cwd, String(q.path), !!q.untracked); return send(200, { ok: true });
          case "patch": await gitops.applyPatch(cwd, String(q.patch ?? ""), q.mode); return send(200, { ok: true });
          case "commit": return send(200, { out: await gitops.commit(cwd, String(q.message ?? ""), !!q.amend) });
          case "branches": return send(200, { branches: await gitops.branches(cwd) });
          case "checkout": await gitops.checkout(cwd, q.branch); return send(200, { ok: true });
          case "branch": await gitops.createBranch(cwd, q.name); return send(200, { ok: true });
          case "compare": return send(200, { files: await gitops.changedBetween(cwd, String(q.a), String(q.b)) });
          case "show": return send(200, { content: await gitops.showAt(cwd, String(q.ref), String(q.path)) });
          case "stash": return send(200, { out: await gitops.stash(cwd, String(q.action ?? "list"), q.arg) });
          case "graph": return send(200, { rows: await gitops.graph(cwd, Number(q.n) || 80) });
          case "blame": return send(200, { lines: await gitops.blame(cwd, String(q.path)) });
          case "resolve": await gitops.resolveConflict(cwd, String(q.path), q.side); return send(200, { ok: true });
          case "fetch": return send(200, { out: await gitops.fetchRemote(cwd) });
          case "pull": return send(200, { out: await gitops.pull(cwd) });
          case "push": return send(200, { out: await gitops.push(cwd) });
        }
        return send(404, { error: "operación de git desconocida" });
      } catch (e) {
        return send(400, { error: String((e as Error).message) });
      }
    }
    if (url.pathname === "/api/imports" && req.method === "GET") {
      const entry = resolveFile(url.searchParams.get("path") ?? "");
      return send(200, { files: await collectImports(entry) });
    }
    if (url.pathname === "/api/file") {
      const file = resolveFile(url.searchParams.get("path") ?? "");
      if (req.method === "GET") {
        try {
          const raw = await fs.readFile(file);
          const content = raw.toString("utf8");
          // binario o en otra codificación: se puede mirar, pero guardarlo como UTF-8 lo estropearía
          const lossy = raw.subarray(0, 8000).includes(0) || !Buffer.from(content).equals(raw);
          return send(200, { content, path: file, ...(lossy ? { lossy: true } : {}) });
        } catch (e: any) {
          return e?.code === "ENOENT" ? send(404, { error: "not found" }) : send(400, { error: String(e?.message ?? e) });
        }
      }
      if (req.method === "PUT") {
        const { content } = await body(req);
        if (typeof content !== "string") return send(400, { error: "Falta el contenido del archivo" }); // sin esto, una petición incompleta lo vaciaría
        await locked(file, () => atomicUserWrite(file, content));
        return send(200, { ok: true });
      }
    }
    if (!url.pathname.startsWith("/api/") && req.method === "GET" && (await serveStatic(url.pathname, res))) return;
    send(404, { error: "not found" });
  } catch (e) {
    if (res.destroyed || res.headersSent) return;
    if (e instanceof InputError) { if (e.status === 413 || e.status === 408) res.setHeader("connection", "close"); return send(e.status, { error: e.message }); }
    if (e instanceof URIError) return send(400, { error: "Dirección no válida" });
    console.error("[kern] error en", req.method, url.pathname, String((e as Error)?.message ?? e).slice(0, 200)); // la respuesta no da detalles; aquí queda la causa
    send(500, { error: "Error interno" });
  }
  } finally { activeRequests--; }
};
const server = tlsOptions ? https.createServer(tlsOptions, handleRequest) : http.createServer(handleRequest);

server.headersTimeout = 10000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
server.maxConnections = 256;
const wss = new WebSocketServer({
  maxPayload: limits.frame,
  perMessageDeflate: false,
  server,
  path: "/ws",
  verifyClient: (info: { req: http.IncomingMessage }) => {
    if (wss.clients.size >= limits.sockets || !httpRate.take() || (info.req.url?.length ?? 0) > 8192) return false;
    let u: URL;
    try { u = new URL(info.req.url ?? "/", "http://x"); } catch { return false; }
    const ip = info.req.socket.remoteAddress ?? "";
    if (u.searchParams.has("share")) return !!TOKEN && !blocked(ip) && hostAllowed(info.req) && sameOrigin(info.req) && u.searchParams.getAll("share").length === 1 && !u.searchParams.has("token") && !!getShare(u.searchParams.get("share")!);
    if (!hostAllowed(info.req) || !sameOrigin(info.req)) { audit("origin.blocked", { path: "/ws", origin: String(info.req.headers.origin ?? "") }, ip); return false; }
    if (blocked(ip)) return false;
    const ok = authed(info.req, u);
    if (!ok) { recordFail(ip); audit("auth.fail", { path: "/ws" }, ip); }
    return ok;
  },
});
const presence = () => broadcast({ type: "command", action: "presence", count: clients.size });

wss.on("connection", (ws: WebSocket, req: http.IncomingMessage) => {
  const rate = new RateLimit(limits.wsRate);
  ws.on("error", () => { /* ws handles protocol errors and closes the connection */ });
  const shareTok = new URL(req.url ?? "/", "http://x").searchParams.get("share");
  if (shareTok) {
    // The guest is never registered in the owner client set.
    const sh = getShare(shareTok);
    if (!sh) return ws.close(1008, "Enlace inválido");
    const sess = manager.get(sh.id);
    if (!sess || sess.exited) { endTerminalShares(sh.id); return ws.close(1008, "Terminal cerrada"); }
    let active = true;
    let unsubscribe: (() => void) | null = null;
    const cleanup = () => { if (!active) return; active = false; sess.listeners.delete(l); red?.discard(); unsubscribe?.(); };
    const close = (reason: string) => { cleanup(); if (ws.readyState === ws.OPEN) ws.close(1008, reason); };
    const out = (o: unknown) => {
      if (!active || !getShare(shareTok) || ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > 512 * 1024) { cleanup(); ws.terminate(); return; }
      ws.send(JSON.stringify(o));
    };
    const red = sh.redact ? makeStreamRedactor((safe) => out({ type: "output", data: safe, id: sh.id })) : null;
    const l = (ev: any) => {
      if (ev.type === "exit") { red?.flush(); out({ type: "exit", code: ev.code, id: sh.id }); }
      else if (ev.type === "output") { if (red) red.push(ev.data); else out({ type: "output", data: ev.data, id: sh.id }); }
    };
    unsubscribe = subscribeShare(shareTok, reason => close(reason === "expired" ? "Enlace caducado" : reason === "terminal" ? "Terminal cerrada" : "Enlace revocado"));
    if (!unsubscribe) return close("Enlace no disponible");
    ws.once("close", cleanup);
    ws.once("error", cleanup);
    // Any guest message is ignored; no owner dispatch, even with a valid owner cookie.
    ws.on("message", () => { if (!rate.take()) ws.close(1008, "Límite de mensajes"); });
    sess.listeners.add(l);
    audit("share.connect", { id: sh.id, shareId: sh.shareId }, req.socket.remoteAddress ?? "");
    out({ type: "ready", id: sh.id, replay: sh.redact ? redactText(sess.buffer) : sess.buffer, cols: sess.proc.cols, rows: sess.proc.rows, redacted: sh.redact });
    return;
  }
  // A cookie-authenticated socket must not outlive the server-side session.
  const session = cookieToken(req);
  const sessionBound = !!TOKEN && sessionValid(session);
  if (sessionBound) {
    const timer = setInterval(() => { if (!sessionValid(session)) ws.close(1008, "Sesión caducada"); }, 1000);
    ws.once("close", () => clearInterval(timer));
  }
  clients.add(ws);
  presence();
  audit("ws.connect", {}, req.socket.remoteAddress ?? "");
  const attached = new Map<string, () => void>();
  const sendJson = (o: unknown) => sendBounded(ws, o);

  const attach = (id: string) => {
    const s = manager.get(id);
    if (!s || attached.has(id)) return;
    const l = (ev: any) => { sendJson({ ...ev, id }); if (ev.type === "exit") { attached.get(id)?.(); attached.delete(id); } };
    s.listeners.add(l);
    attached.set(id, () => s.listeners.delete(l));
  };

  let pending = 0, pendingBytes = 0;
  let queue = Promise.resolve();
  ws.on("message", (raw, binary) => {
    if (ws.readyState !== ws.OPEN) return;
    const bytes = Buffer.byteLength(raw.toString());
    if (binary || !rate.take() || pending >= 32 || pendingBytes + bytes > 512 * 1024) { ws.close(binary ? 1003 : 1008, "Mensaje rechazado"); return; }
    let msg;
    try { msg = terminalMessage(raw.toString()); } catch { ws.close(1008, "Mensaje inválido"); return; }
    pending++; pendingBytes += bytes;
    queue = queue.then(async () => {
      if (ws.readyState !== ws.OPEN) return;
      if (sessionBound && !touchSession(session)) { ws.close(1008, "Sesión caducada"); return; }
    switch (msg.type) {
      case "create": {
        audit("pty.create", { id: msg.id }, req.socket.remoteAddress ?? "");
        const existed = manager.get(msg.id);
        const extraEnv = !existed && typeof msg.envFile === "string" && msg.envFile ? await readEnvFile(msg.cwd, msg.envFile) : {}; // sin envFile no hay await: el orden de mensajes no cambia
        if (ws.readyState !== ws.OPEN) return;
        // un fallo al abrir una terminal se enseña en ella; cerrar la conexión dejaría sin servicio a todas las demás
        try { manager.create(msg.id, msg.cols, msg.rows, msg.cwd, undefined, undefined, extraEnv); }
        catch (e) { if (e instanceof InputError) throw e; audit("pty.create.fail", { id: msg.id }, req.socket.remoteAddress ?? ""); sendJson({ type: "output", id: msg.id, data: `\r\nNo se pudo abrir la terminal: ${String((e as Error).message).slice(0, 200)}\r\n` }); return; }
        const s = manager.get(msg.id)!;
        sendJson({ type: "ready", id: msg.id, replay: existed ? s.buffer : "", existed: !!existed });
        if (existed) remote.resizeFromDesktop(msg.id, msg.cols, msg.rows);
        attach(msg.id);
        break;
      }
      case "input":
        manager.write(msg.id, msg.data);
        break;
      case "resize":
        remote.resizeFromDesktop(msg.id, msg.cols, msg.rows);
        break;
      case "kill":
        audit("pty.kill", { id: msg.id }, req.socket.remoteAddress ?? "");
        attached.get(msg.id)?.();
        attached.delete(msg.id);
        manager.kill(msg.id);
        break;
    }
    }).catch(() => { ws.close(1008, "Operación rechazada"); }).finally(() => { pending--; pendingBytes -= bytes; });
  });
  ws.on("close", () => { clients.delete(ws); presence(); attached.forEach((d) => d()); });
});

// ---- encadenado de agentes: cuando A termina, su resultado se envía al agente B enlazado ----
const CHAINS = path.join(KERN_HOME, "chains.json");
let chains: [string, string][] = [];
fs.readFile(CHAINS, "utf8").then((t) => { const j = JSON.parse(t); if (Array.isArray(j)) chains = j.filter((l) => Array.isArray(l) && l.length === 2); }).catch(() => {});
async function handoff(from: string) {
  for (const [a, b] of chains) {
    if (a !== from || !agents.agents.has(b) || agents.status(b) === "done") continue;
    try {
      const s = await agents.summary(from);
      const text = `[Resultado del agente «${s.name}» (rama ${s.branch})]\n${s.files.length ? "Archivos cambiados: " + s.files.join(", ") + "\n" : ""}Última salida:\n${s.tail}\n[Fin del resultado] Continúa a partir de esto.`;
      manager.write(b, text.replace(/\r?\n/g, " / ").slice(0, 3500) + "\r");
      audit("agent.handoff", { from, to: b }, "");
      broadcast({ type: "command", action: "toast", text: `«${s.name}» terminó: resultado enviado a ${agents.agents.get(b)!.name}` });
    } catch (e) { broadcast({ type: "command", action: "toast", text: `Encadenado falló: ${String((e as Error).message).slice(0, 100)}` }); }
  }
}

// ---- hooks: fire on agent status transitions ----
const lastStatus = new Map<string, string>();
setInterval(async () => {
  for (const a of agents.list()) {
    const prev = lastStatus.get(a.id);
    lastStatus.set(a.id, a.status);
    if (!prev || prev === a.status) continue;
    if (a.status === "done") handoff(a.id);
    const ev = a.status === "done" ? "agent.done" : a.status === "waiting" ? "agent.waiting" : null;
    if (!ev) continue;
    for (const h of await loadHooks()) {
      if (h.event !== ev) continue;
      const fill = (t: string) => t.replace(/\{name\}/g, a.name).replace(/\{id\}/g, a.id).replace(/\{branch\}/g, a.branch);
      if (h.note) {
        const text = fill(h.note);
        await fs.appendFile(MEMORY_FILE, `\n- [${new Date().toISOString()}] ${text}\n`).catch(() => {});
        broadcast({ type: "command", action: "toast", text });
      }
      if (h.notify) notify(fill(h.notify)).then((s) => s.length || broadcast({ type: "command", action: "toast", text: "notify: sin webhooks configurados" })).catch((e) => broadcast({ type: "command", action: "toast", text: `notify falló: ${e.message}` }));
      if (h.run) audit("hook.run", { event: ev, cmd: fill(h.run), agent: a.id });
      if (h.run) run(a.worktree, process.platform === "win32" ? "cmd" : "bash", process.platform === "win32" ? ["/c", fill(h.run)] : ["-lc", fill(h.run)])
        .then((out) => broadcast({ type: "command", action: "toast", text: `hook ${ev}: ${out.trim().slice(0, 120) || "ok"}` }))
        .catch((e) => broadcast({ type: "command", action: "toast", text: `hook ${ev} falló: ${String(e.message).slice(0, 120)}` }));
    }
  }
}, 2000);

purgeHistory(getSettings().historyDays).catch(() => {});
// copia automática de layouts y ajustes: poco después de arrancar y luego cada 6 horas (solo si algo cambió)
if (!envv("NO_BACKUP")) { setTimeout(() => makeBackup().catch(() => {}), 8000).unref(); setInterval(() => makeBackup().catch(() => {}), 6 * 3600_000).unref(); }
setInterval(() => purgeHistory(getSettings().historyDays).catch(() => {}), 6 * 3600_000);

server.on("error", (e: NodeJS.ErrnoException) => {
  if (server.listening) return void console.error("[kern] error del servidor:", e.message);
  console.error(e.code === "EADDRINUSE" ? `El puerto ${PORT} ya está en uso: ¿hay otro Celyn abierto? Ciérralo o elige otro con KERN_PORT.` : `No se pudo escuchar en ${HOST}:${PORT}: ${e.message}`);
  process.exit(1);
});
wss.on("error", () => {}); // ws repite el error del servidor: ya se trata arriba
server.listen(PORT, HOST, () => {
  console.log(`kern daemon on ${HOST}:${PORT}${TOKEN ? " (token requerido)" : ""}`);
});
const shutdown = createShutdown({
  exit: (code) => process.exit(code),
  log: (m) => console.log("[kern] " + m),
  steps: [
    { name: "audit.stop", run: () => audit("daemon.stop", {}, "") },
    { name: "cerrar-conexiones", run: () => { server.close(); for (const c of wss.clients) c.close(1001, "apagado"); (server as any).closeIdleConnections?.(); } },
    { name: "celular", run: () => remote.stop() },
    { name: "depuradores", run: () => stopAllDebug() },
    { name: "terminales", run: () => manager.killAll() },
    { name: "vaciar-auditoria", run: () => flushAudit() },
  ],
});
process.on("SIGINT", () => { void shutdown("SIGINT"); });
process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGBREAK", () => { void shutdown("SIGBREAK"); });
process.on("exit", () => stopAllDebug());
