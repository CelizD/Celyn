import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";

// ---------- secretos (solo escritura desde la UI) ----------
export const SECRET_KEYS = ["github_token", "linear_key", "slack_webhook", "discord_webhook"] as const;
const FILE = path.join(KERN_HOME, "secrets.json");

async function readSecrets(): Promise<Record<string, string>> {
  try { return JSON.parse(await fs.readFile(FILE, "utf8")); } catch { return {}; }
}
export async function secretNames() {
  const s = await readSecrets();
  return SECRET_KEYS.filter((k) => s[k]);
}
export async function setSecret(key: string, value: string) {
  if (!(SECRET_KEYS as readonly string[]).includes(key)) throw new Error("clave no permitida");
  const s = await readSecrets();
  if (value) s[key] = value; else delete s[key];
  await fs.mkdir(KERN_HOME, { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
}
const secret = async (k: string) => (await readSecrets())[k] ?? "";

const exec = (cmd: string, args: string[], cwd?: string) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { cwd, timeout: 8000 }, (e, o, er) => (e ? rej(new Error(er.trim() || e.message)) : res(o))));

// ---------- GitHub ----------
const GH = () => process.env.KERN_GITHUB_API ?? "https://api.github.com";

async function githubToken() {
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
  if (slack) { await post(slack, { text }); sent.push("slack"); }
  if (discord) { await post(discord, { content: text.slice(0, 1900) }); sent.push("discord"); }
  return sent;
}
