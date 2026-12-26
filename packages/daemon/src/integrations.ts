import { envv } from "./env.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { masterKey, encrypt, decrypt, isEncrypted } from "./vault.js";
import { atomicPrivateWrite } from "./atomic.js";
import crypto from "node:crypto";

// ---------- secretos (solo escritura desde la UI) ----------
export const SECRET_KEYS = ["github_token", "gitlab_token", "gitlab_url", "github_client_id", "gitlab_client_id", "linear_key", "slack_webhook", "discord_webhook"] as const;
const FILE = path.join(KERN_HOME, "secrets.json");

export const DB_KEY = /^db:[\w .-]{1,40}$/;
const unavailable = () => new Error("Vault bloqueado o dañado; desbloquea la clave original. No se modificaron las credenciales.");
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(op: () => Promise<T>): Promise<T> {
  const result = queue.then(op, op);
  queue = result.catch(() => {});
  return result;
}
async function readRaw(): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(await fs.readFile(FILE, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.values(raw).some(v => typeof v !== "string")) throw unavailable();
    return raw;
  } catch (e: any) { if (e?.code === "ENOENT") return {}; throw unavailable(); }
}
async function writeSecrets(s: Record<string, string>, key: Buffer) {
  const stored = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, encrypt(v, key, k)]));
  await atomicPrivateWrite(FILE, JSON.stringify(stored, null, 2));
}
async function unlocked(key: Buffer): Promise<Record<string, string>> {
  const raw = await readRaw();
  const out: Record<string, string> = Object.create(null);
  try {
    for (const [k, v] of Object.entries(raw)) out[k] = isEncrypted(v) ? decrypt(v, key, k) : v;
  } catch { throw unavailable(); }
  if (Object.values(raw).some(v => !v.startsWith("enc2:"))) await writeSecrets(out, key);
  return out;
}
async function readSecrets(): Promise<Record<string, string>> {
  return serialized(async () => {
    const { key } = await masterKey();
    if (!key) return Object.create(null);
    try { return await unlocked(key); } catch { return Object.create(null); }
  });
}
export async function secretsProtection() { return (await masterKey()).how; }
export async function vaultStatus() {
  return serialized(async () => {
    const { key, how } = await masterKey();
    if (!key) return { configured: [], protection: how, locked: true };
    try { const s = await unlocked(key); return { configured: SECRET_KEYS.filter(k => s[k]), protection: how, locked: false }; }
    catch { return { configured: [], protection: how, locked: true }; }
  });
}
export async function secretNames() { return (await vaultStatus()).configured; }
export async function dbConnectionNames() {
  return Object.keys(await readSecrets()).filter((k) => DB_KEY.test(k)).map((k) => k.slice(3)).sort();
}
export async function dbConnectionUrl(name: string) {
  const u = (await readSecrets())["db:" + name];
  if (!u) throw new Error("Conexión no disponible; comprueba el nombre y desbloquea el vault");
  return u;
}
export async function setSecret(key: string, value: string) {
  if (typeof key !== "string" || (!(SECRET_KEYS as readonly string[]).includes(key) && !DB_KEY.test(key))) throw new Error("clave no permitida");
  if (DB_KEY.test(key) && value && !/^(postgres(ql)?|mysql|mariadb):\/\//i.test(value)) throw new Error("La conexión debe ser una URL postgres:// o mysql://");
  return serialized(async () => {
    const { key: master } = await masterKey();
    if (!master) throw unavailable();
    const s = await unlocked(master);
    if (value) s[key] = value; else delete s[key];
    if (key === "gitlab_token") delete s.gitlab_oauth; // otra cuenta o desconexión: la renovación de la anterior ya no vale
    await writeSecrets(s, master);
  });
}
/** Datos de renovación de la sesión de GitLab. Van en la bóveda, pero la interfaz no puede leerlos ni escribirlos */
export interface GitlabSession { refresh: string; expires: number; base: string; clientId: string }
/** Guarda a la vez el token y su renovación. Con `previous`, solo si la cuenta no ha cambiado mientras tanto */
export async function setGitlabSession(token: string, session: GitlabSession | null, previous?: string) {
  return serialized(async () => {
    const { key } = await masterKey();
    if (!key) throw unavailable();
    const s = await unlocked(key);
    if (previous !== undefined && s.gitlab_token !== previous) return;
    s.gitlab_token = token;
    if (session) s.gitlab_oauth = JSON.stringify(session); else delete s.gitlab_oauth;
    await writeSecrets(s, key);
  });
}
/** Secretos propios de Celyn: la interfaz no puede leerlos, escribirlos ni ver que existen. Con la bóveda bloqueada dan error */
const INTERNAL = ["remote_identity"] as const;
export async function internalSecret(name: (typeof INTERNAL)[number]) {
  return serialized(async () => { const { key } = await masterKey(); if (!key) throw unavailable(); return (await unlocked(key))[name] ?? ""; });
}
export async function setInternalSecret(name: (typeof INTERNAL)[number], value: string) {
  return serialized(async () => {
    const { key } = await masterKey();
    if (!key) throw unavailable();
    const s = await unlocked(key);
    s[name] = value;
    await writeSecrets(s, key);
  });
}
/** Encrypt all migrated SQL URLs in one transaction before replacing the layout. */
export async function migrateSqlUrls(urls: string[]): Promise<string[]> {
  return serialized(async () => {
    const { key } = await masterKey();
    if (!key) throw unavailable();
    const s = await unlocked(key);
    const aliases = urls.map(url => {
      const existing = Object.keys(s).find(k => DB_KEY.test(k) && s[k] === url);
      if (existing) return "@" + existing.slice(3);
      const name = "migrated-" + crypto.randomBytes(12).toString("hex");
      s["db:" + name] = url;
      return "@" + name;
    });
    await writeSecrets(s, key);
    return aliases;
  });
}
export const secret = async (k: string) => (await readSecrets())[k] ?? "";

const exec = (cmd: string, args: string[], cwd?: string) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { cwd, timeout: 8000 }, (e, o, er) => (e ? rej(new Error(er.trim() || e.message)) : res(o))));

// ---------- GitHub ----------
export const GH = () => envv("GITHUB_API") ?? "https://api.github.com";

export async function githubToken() {
  return process.env.GITHUB_TOKEN || (await secret("github_token")) || (await exec("gh", ["auth", "token"]).then((t) => t.trim()).catch(() => ""));
}

export function parseRepo(remote: string): string | null {
  const m = remote.trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

async function gh<T>(p: string, token: string): Promise<T> {
  const r = await fetch(GH() + p, { headers: { accept: "application/vnd.github+json", "user-agent": "kern", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.json() as Promise<T>;
}

/** Combina estados clásicos y check-runs (Actions) en: success | failure | pending | none */
export function ciState(status: string, runs: { status: string; conclusion: string | null }[]): string {
  const bad = ["failure", "timed_out", "cancelled", "action_required", "startup_failure"];
  if (status === "failure" || status === "error" || runs.some((r) => r.conclusion && bad.includes(r.conclusion))) return "failure";
  if (status === "pending" || runs.some((r) => r.status !== "completed")) return "pending";
  if (status === "success" || runs.length) return "success";
  return "none";
}

export async function githubOverview(o: { repo?: string; cwd?: string }) {
  let repo = o.repo?.trim();
  if (!repo) {
    const cwd = (o.cwd ?? "~").replace(/^~/, os.homedir());
    repo = parseRepo(await exec("git", ["remote", "get-url", "origin"], cwd).catch(() => "")) ?? "";
  }
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Indica el repo como dueño/nombre (o una carpeta con remoto de GitHub)");
  const token = await githubToken();
  const [prs, issues] = await Promise.all([
    gh<any[]>(`/repos/${repo}/pulls?state=open&per_page=15`, token),
    gh<any[]>(`/repos/${repo}/issues?state=open&per_page=30`, token),
  ]);
  const withCi = await Promise.all(prs.map(async (p) => {
    let ci = "none";
    try {
      const [st, cr] = await Promise.all([
        gh<any>(`/repos/${repo}/commits/${p.head.sha}/status`, token),
        gh<any>(`/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=50`, token).catch(() => ({ check_runs: [] })),
      ]);
      ci = ciState(st.total_count ? st.state : "none", cr.check_runs ?? []);
    } catch {}
    return { number: p.number, title: p.title, author: p.user?.login, url: p.html_url, draft: !!p.draft, ci };
  }));
  return {
    repo, authenticated: !!token,
    prs: withCi,
    issues: issues.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, author: i.user?.login, url: i.html_url, labels: (i.labels ?? []).map((l: any) => l.name) })),
  };
}

// ---------- Linear ----------
export async function linearIssues() {
  const key = process.env.LINEAR_API_KEY || (await secret("linear_key"));
  if (!key) throw new Error("Falta la clave de Linear (paleta → Configurar Linear…)");
  const r = await fetch(envv("LINEAR_API") ?? "https://api.linear.app/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: key },
    body: JSON.stringify({ query: `{ viewer { name assignedIssues(first: 30, filter: { state: { type: { nin: ["completed","canceled"] } } }) { nodes { identifier title url priority state { name } } } } }` }),
    signal: AbortSignal.timeout(15000),
  });
  const j: any = await r.json();
  if (!r.ok || j.errors) throw new Error("Linear: " + (j.errors?.[0]?.message ?? r.status));
  return { user: j.data.viewer.name, issues: j.data.viewer.assignedIssues.nodes };
}

// ---------- Notificaciones Slack / Discord ----------
export async function notify(text: string): Promise<string[]> {
  const sent: string[] = [];
  const slack = process.env.SLACK_WEBHOOK_URL || (await secret("slack_webhook"));
  const discord = process.env.DISCORD_WEBHOOK_URL || (await secret("discord_webhook"));
  const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) })
    .then((r) => { if (!r.ok) throw new Error(String(r.status)); });
  // si uno falla, el otro se envía igualmente
  const failed: string[] = [];
  const attempt = async (name: string, url: string, body: unknown) => { try { await post(url, body); sent.push(name); } catch (e) { failed.push(`${name}: ${(e as Error).message}`); } };
  if (slack) await attempt("slack", slack, { text });
  if (discord) await attempt("discord", discord, { content: text.slice(0, 1900) });
  if (failed.length) throw new Error(failed.join("; ") + (sent.length ? ` (sí se envió a ${sent.join(", ")})` : ""));
  return sent;
}

// ---------- GitLab (gitlab.com o instancia propia) ----------
export async function gitlabBase() {
  const u = envv("GITLAB_API") || (await secret("gitlab_url")) || "https://gitlab.com";
  return u.replace(/\/+$/, "").replace(/\/api\/v4$/, "");
}
export async function gitlabToken() {
  if (process.env.GITLAB_TOKEN) return process.env.GITLAB_TOKEN;
  const s = await readSecrets();
  const token = s.gitlab_token ?? "";
  let o: GitlabSession | null = null;
  try { o = JSON.parse(s.gitlab_oauth ?? "null"); } catch {}
  if (!token || !o?.refresh || o.expires - Date.now() > 60_000 || o.base !== (await gitlabBase())) return token;
  // la renovación es de un solo uso: las peticiones simultáneas comparten la misma
  const { refreshGitlab } = await import("./oauth.js");
  const session = o;
  renewing ??= refreshGitlab(token, session).finally(() => { renewing = undefined; });
  return renewing;
}

let renewing: Promise<string> | undefined;

/** Los tokens de «Iniciar sesión» (OAuth, 64 hexadecimales) solo valen como Bearer; los personales van en PRIVATE-TOKEN */
export const gitlabAuth = (token: string): Record<string, string> => (!token ? {} : /^[0-9a-f]{64}$/.test(token) ? { authorization: `Bearer ${token}` } : { "private-token": token });

/** Ruta del proyecto (grupo/sub/nombre) a partir del remoto, si es del host indicado */
export function parseGitlabProject(remote: string, host: string): string | null {
  const r = remote.trim().replace(/\.git$/, "");
  const m = r.match(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+)$/i);
  if (!m || m[1].toLowerCase() !== host.toLowerCase() || !m[2].includes("/")) return null;
  return m[2];
}

async function gl<T>(base: string, p: string, token: string): Promise<T> {
  const r = await fetch(`${base}/api/v4${p}`, { headers: { ...gitlabAuth(token), "user-agent": "kern" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`GitLab ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.json() as Promise<T>;
}

export function gitlabCi(status: string | undefined): string {
  if (!status) return "none";
  if (status === "success") return "success";
  if (status === "failed" || status === "canceled") return "failure";
  if (status === "skipped" || status === "manual") return "none";
  return "pending";
}

export async function gitlabOverview(o: { repo?: string; cwd?: string }) {
  const base = await gitlabBase();
  let project = o.repo?.trim();
  if (!project) {
    const cwd = (o.cwd ?? "~").replace(/^~/, os.homedir());
    const remote = await exec("git", ["remote", "get-url", "origin"], cwd).catch(() => "");
    project = parseGitlabProject(remote, new URL(base).hostname) ?? "";
  }
  if (!project || !project.includes("/")) throw new Error("Indica el proyecto como grupo/proyecto (o una carpeta cuyo remoto sea de tu GitLab)");
  const token = await gitlabToken();
  const id = encodeURIComponent(project);
  const [mrs, issues] = await Promise.all([
    gl<any[]>(base, `/projects/${id}/merge_requests?state=opened&per_page=15`, token),
    gl<any[]>(base, `/projects/${id}/issues?state=opened&per_page=30`, token),
  ]);
  const prs = await Promise.all(mrs.map(async (m) => {
    let ci = "none";
    try { ci = gitlabCi((await gl<any[]>(base, `/projects/${id}/pipelines?sha=${m.sha}&per_page=1`, token))[0]?.status); } catch {}
    return { number: m.iid, title: m.title, author: m.author?.username, url: m.web_url, draft: !!(m.draft ?? m.work_in_progress), ci };
  }));
  return {
    repo: project, authenticated: !!token, prs,
    issues: issues.map((i) => ({ number: i.iid, title: i.title, author: i.author?.username, url: i.web_url, labels: i.labels ?? [] })),
  };
}

// ---------- Cuentas conectadas ----------
export async function connections() {
  const ghTok = await githubToken();
  const glTok = await gitlabToken();
  const base = await gitlabBase();
  const probe = async <T>(f: () => Promise<T>) => { try { return await f(); } catch (e) { return { error: String((e as Error).message).slice(0, 120) } as const; } };
  const [ghUser, glUser] = await Promise.all([
    ghTok ? probe(() => gh<any>("/user", ghTok)) : Promise.resolve(null),
    glTok ? probe(() => gl<any>(base, "/user", glTok)) : Promise.resolve(null),
  ]);
  const ok = (u: any, name: string) => (u && !u.error ? { connected: true, user: u[name] } : { connected: false, error: u?.error });
  return {
    github: { ...ok(ghUser, "login"), hasToken: !!ghTok, source: process.env.GITHUB_TOKEN ? "variable de entorno" : (await secret("github_token")) ? "Kern" : ghTok ? "gh (CLI)" : "" },
    gitlab: { ...ok(glUser, "username"), hasToken: !!glTok, host: new URL(base).host, source: process.env.GITLAB_TOKEN ? "variable de entorno" : glTok ? "Kern" : "" },
  };
}
