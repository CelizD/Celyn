import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { locked, readJson, writeAtomic } from "./store.js";
import { masterKey, encrypt, decrypt, isEncrypted } from "./vault.js";

// ---------- secretos (solo escritura desde la UI) ----------
export const SECRET_KEYS = ["github_token", "gitlab_token", "gitlab_url", "github_client_id", "gitlab_client_id", "linear_key", "slack_webhook", "discord_webhook"] as const;
const FILE = path.join(KERN_HOME, "secrets.json");

/** Los valores que se pueden leer y, aparte, los cifrados que ahora no (llavero bloqueado): nunca se descartan al guardar */
async function openSecrets(): Promise<{ plain: Record<string, string>; sealed: Record<string, string>; legacy: boolean; key: Buffer | null }> {
  const raw = await readJson<Record<string, string>>(FILE, {});
  const { key } = await masterKey();
  const plain: Record<string, string> = {}, sealed: Record<string, string> = {};
  let legacy = false;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "string") continue;
    if (!isEncrypted(v)) { plain[k] = v; legacy = true; continue; }
    try { if (!key) throw new Error("sin clave"); plain[k] = decrypt(v, key); } catch { sealed[k] = v; }
  }
  return { plain, sealed, legacy, key };
}
async function changeSecrets(change: (s: Record<string, string>, sealed: Record<string, string>) => void) {
  await locked(FILE, async () => {
    const { plain, sealed, key } = await openSecrets();
    change(plain, sealed);
    const stored = { ...sealed, ...Object.fromEntries(Object.entries(plain).map(([k, v]) => [k, key ? encrypt(v, key) : v])) };
    await writeAtomic(FILE, JSON.stringify(stored, null, 2), 0o600);
  });
}
async function readSecrets(): Promise<Record<string, string>> {
  try {
    const { plain, legacy, key } = await openSecrets();
    if (legacy && key) changeSecrets(() => {}).catch(() => {}); // migra los secretos antiguos en texto plano
    return plain;
  } catch { return {}; }
}
export async function secretsProtection() { return (await masterKey()).how; }
export async function secretNames() {
  const s = await readSecrets();
  return SECRET_KEYS.filter((k) => s[k]);
}
export const DB_KEY = /^db:[\w .-]{1,40}$/;
/** Nombres (nunca las URL) de las conexiones SQL guardadas */
export async function dbConnectionNames() {
  return Object.keys(await readSecrets()).filter((k) => DB_KEY.test(k)).map((k) => k.slice(3)).sort();
}
export async function dbConnectionUrl(name: string) {
  const u = (await readSecrets())["db:" + name];
  if (!u) throw new Error(`No existe la conexión «${name}»`);
  return u;
}
export async function setSecret(key: string, value: string) {
  if (!(SECRET_KEYS as readonly string[]).includes(key) && !DB_KEY.test(key)) throw new Error("clave no permitida");
  if (DB_KEY.test(key) && value && !/^(postgres(ql)?|mysql|mariadb):\/\//i.test(value)) throw new Error("La conexión debe ser una URL postgres:// o mysql://");
  await changeSecrets((s, sealed) => { delete sealed[key]; if (value) s[key] = value; else delete s[key]; });
}
export const secret = async (k: string) => (await readSecrets())[k] ?? "";

const exec = (cmd: string, args: string[], cwd?: string) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { cwd, timeout: 8000 }, (e, o, er) => (e ? rej(new Error(er.trim() || e.message)) : res(o))));

// ---------- GitHub ----------
export const GH = () => process.env.KERN_GITHUB_API ?? "https://api.github.com";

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
  const r = await fetch(process.env.KERN_LINEAR_API ?? "https://api.linear.app/graphql", {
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
  const u = process.env.KERN_GITLAB_API || (await secret("gitlab_url")) || "https://gitlab.com";
  return u.replace(/\/+$/, "").replace(/\/api\/v4$/, "");
}
export async function gitlabToken() {
  return process.env.GITLAB_TOKEN || (await secret("gitlab_token"));
}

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
