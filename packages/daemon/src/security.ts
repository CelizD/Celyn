import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import type { TLSSocket } from "node:tls";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KERN_HOME } from "./layouts.js";

export const TOKEN = process.env.KERN_TOKEN ?? "";
export const HOST = process.env.KERN_HOST ?? "127.0.0.1";
export const TLS_CERT = process.env.KERN_TLS_CERT ?? "";
export const TLS_KEY = process.env.KERN_TLS_KEY ?? "";
export const TLS_HOST = process.env.KERN_TLS_HOST ?? "";
export const TLS_ENABLED = !!TLS_CERT && !!TLS_KEY;
export const isSecureRequest = (req: http.IncomingMessage) => (req.socket as TLSSocket | undefined)?.encrypted === true;

const eq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export const SESSION_TTL_MS = 8 * 60 * 60_000;
export const SESSION_IDLE_MS = 30 * 60_000;
const sessions = new Map<string, { expires: number; idle: number }>();
const MAX_SESSIONS = 256;
export function createSession(now = Date.now()): string {
  for (const [id, session] of sessions) if (session.expires <= now || session.idle <= now) sessions.delete(id);
  while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
  const id = crypto.randomBytes(32).toString("base64url");
  sessions.set(id, { expires: now + SESSION_TTL_MS, idle: now + SESSION_IDLE_MS });
  return id;
}
export function sessionValid(id: string, now = Date.now()): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  if (session.expires <= now || session.idle <= now) { sessions.delete(id); return false; }
  return true;
}
export function touchSession(id: string, now = Date.now()): boolean {
  if (!sessionValid(id, now)) return false;
  sessions.get(id)!.idle = now + SESSION_IDLE_MS;
  return true;
}
export function clearSessions() { sessions.clear(); }
export const INVITE_TTL_MS = 5 * 60_000;
const invites = new Map<string, number>();
export function createInvite(now = Date.now()): string {
  for (const [id, expires] of invites) if (expires <= now) invites.delete(id);
  while (invites.size >= 64) invites.delete(invites.keys().next().value!);
  const id = crypto.randomBytes(32).toString("base64url");
  invites.set(id, now + INVITE_TTL_MS);
  return id;
}
export function consumeInvite(id: string, now = Date.now()): boolean {
  const expires = invites.get(id);
  invites.delete(id);
  return expires !== undefined && expires > now;
}
export function validToken(value: string): boolean { return !!TOKEN && !!value && eq(value, TOKEN); }
export function cookieToken(req: http.IncomingMessage) {
  return /(?:^|;\s*)kern=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
}

/** true when no token is configured, or the request carries the right one */
export function authed(req: http.IncomingMessage, url: URL): boolean {
  if (!TOKEN) return true;
  const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1] ?? "";
  return validToken(bearer) || touchSession(cookieToken(req)) || validLocalQueryToken(req, url);
}

// ---------- defensa contra páginas web ajenas y fuerza bruta ----------
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
export function validLocalQueryToken(req: http.IncomingMessage, url: URL): boolean {
  return isLoopbackIp(req.socket?.remoteAddress ?? "") && validToken(url.searchParams.get("token") ?? "");
}
export function assertSafeBind(host: string, token: string, cert = "", key = "", publicHost = "") {
  if (!!cert !== !!key) throw new Error("Celyn: configura KERN_TLS_CERT y KERN_TLS_KEY juntos");
  if (!LOOPBACK.has(host.toLowerCase()) && (token.trim().length < 16 || /\s/.test(token))) {
    throw new Error("Celyn: acceso de red requiere KERN_TOKEN de al menos 16 caracteres sin espacios");
  }
  if (!LOOPBACK.has(host.toLowerCase())) {
    if (!cert || !key || !publicHost) throw new Error("Celyn: acceso remoto exige TLS y KERN_TLS_HOST");
    if (!/^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])$/.test(publicHost)) throw new Error("Celyn: KERN_TLS_HOST inválido");
    if (LOOPBACK.has(publicHost.toLowerCase())) throw new Error("Celyn: KERN_TLS_HOST debe identificar este equipo en la red");
  }
}
const extraHosts = new Set((process.env.KERN_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
const hostName = (h: string) => h.toLowerCase().replace(/:\d+$/, "");

/** Si la petición trae Origin (navegadores en POST, PUT, DELETE y WebSocket), debe ser el mismo sitio.
 *  Impide que cualquier página que visites use el daemon de tu máquina. */
export function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(req.method ?? "GET") || !!req.headers.upgrade;
  if (unsafe && req.headers["sec-fetch-site"] === "cross-site") return false;
  if (!origin) return !(unsafe && !!cookieToken(req));
  try {
    const expected = new URL(`${isSecureRequest(req) ? "https" : "http"}://${req.headers.host ?? ""}`);
    const supplied = new URL(String(origin));
    return supplied.origin === expected.origin && supplied.href === supplied.origin + "/";
  } catch { return false; }
}

/** Sin token y en local, solo se atiende a localhost (evita el «DNS rebinding»). Con token o abierto a la red manda el token. */
export function hostAllowed(req: http.IncomingMessage): boolean {
  const h = hostName(String(req.headers.host ?? ""));
  if (!LOOPBACK.has(HOST.toLowerCase())) return !!TOKEN && TLS_ENABLED && h === TLS_HOST.toLowerCase();
  return LOOPBACK.has(h) || extraHosts.has(h);
}

const fails = new Map<string, { n: number; first: number; until: number }>();
export const AUTH_LIMIT = { max: 10, windowMs: 60_000, lockMs: 5 * 60_000 };
/** true si esta IP está bloqueada por demasiados intentos fallidos */
export function blocked(ip: string, now = Date.now()): boolean { if (isLoopbackIp(ip)) return false; const f = fails.get(ip); return !!f && f.until > now; }
const isLoopbackIp = (ip: string) => /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(ip);
export function recordFail(ip: string, now = Date.now()): void {
  if (isLoopbackIp(ip)) return; // evita bloquearte a ti mismo desde esta máquina
  let f = fails.get(ip);
  if (!f || now - f.first > AUTH_LIMIT.windowMs) f = { n: 0, first: now, until: 0 };
  f.n++;
  if (f.n >= AUTH_LIMIT.max) f.until = now + AUTH_LIMIT.lockMs;
  fails.set(ip, f);
  if (fails.size > 5000) for (const [k, v] of fails) if (v.until < now && now - v.first > AUTH_LIMIT.windowMs) fails.delete(k);
}
export const resetFails = () => fails.clear();

export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "frame-src http: https:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};

export const setCookie = (res: http.ServerResponse) =>
  res.setHeader("set-cookie", `kern=${createSession()}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`);

// ---------- audit log ----------
const AUDIT = path.join(KERN_HOME, "audit.log");
export const AUDIT_FILE = AUDIT;
export async function audit(event: string, data: Record<string, unknown> = {}, ip = "") {
  try {
    await fs.mkdir(KERN_HOME, { recursive: true });
    await fs.appendFile(AUDIT, JSON.stringify({ t: new Date().toISOString(), event, ip, ...data }) + "\n");
  } catch {}
}
export async function readAudit(n = 200) {
  try {
    return (await fs.readFile(AUDIT, "utf8")).split("\n").filter(Boolean).slice(-n).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

// ---------- static app (headless mode) ----------
const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIST = process.env.KERN_APP_DIST ?? path.resolve(here, "../../app/dist");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".woff2": "font/woff2", ".map": "application/json" };

export async function serveStatic(pathname: string, res: http.ServerResponse): Promise<boolean> {
  const rel = path.normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
  let file = path.join(APP_DIST, rel || "index.html");
  if (file !== APP_DIST && !file.startsWith(APP_DIST + path.sep)) return false; // con separador: «dist» no debe dejar pasar «dist-otro»
  try {
    if ((await fs.stat(file)).isDirectory()) file = path.join(file, "index.html");
  } catch {
    file = path.join(APP_DIST, "index.html"); // SPA fallback
  }
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

// ---------- plugins ----------
export const PLUGINS_DIR = path.join(KERN_HOME, "plugins");
export async function listPlugins(): Promise<string[]> {
  if (process.env.KERN_ENABLE_TRUSTED_PLUGINS !== "1") return [];
  try { return (await fs.readdir(PLUGINS_DIR)).filter((f) => f.endsWith(".js") || f.endsWith(".mjs")); }
  catch { return []; }
}
export async function servePlugin(name: string, res: http.ServerResponse): Promise<boolean> {
  if (process.env.KERN_ENABLE_TRUSTED_PLUGINS !== "1" || !/^[\w.-]+\.m?js$/.test(name)) return false;
  try {
    const data = await fs.readFile(path.join(PLUGINS_DIR, name));
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(data);
    return true;
  } catch { return false; }
}
