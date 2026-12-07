import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KERN_HOME } from "./layouts.js";

export const TOKEN = process.env.KERN_TOKEN ?? "";
export const HOST = process.env.KERN_HOST ?? "127.0.0.1";

const eq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function cookieToken(req: http.IncomingMessage) {
  return /(?:^|;\s*)kern=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
}

/** true when no token is configured, or the request carries the right one */
export function authed(req: http.IncomingMessage, url: URL): boolean {
  if (!TOKEN) return true;
  const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1] ?? "";
  return [bearer, cookieToken(req), url.searchParams.get("token") ?? ""].some((t) => t && eq(t, TOKEN));
}

export const setCookie = (res: http.ServerResponse) =>
  res.setHeader("set-cookie", `kern=${TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);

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
  if (!file.startsWith(APP_DIST)) return false;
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
  try { return (await fs.readdir(PLUGINS_DIR)).filter((f) => f.endsWith(".js") || f.endsWith(".mjs")); }
  catch { return []; }
}
export async function servePlugin(name: string, res: http.ServerResponse): Promise<boolean> {
  if (!/^[\w.-]+\.m?js$/.test(name)) return false;
  try {
    const data = await fs.readFile(path.join(PLUGINS_DIR, name));
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(data);
    return true;
  } catch { return false; }
}
