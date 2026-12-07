// Revisión de pull requests (GitHub) y merge requests (GitLab): detalle con diff, comentarios, comentarios en línea, aprobar.
import { GH, githubToken, gitlabBase, gitlabToken } from "./integrations.js";

export type Provider = "github" | "gitlab";
export interface ReviewFile { path: string; oldPath?: string; status: string; additions: number; deletions: number; patch: string }
export interface ReviewComment { id: string; author: string; body: string; createdAt: string; path?: string; line?: number; url?: string }
export interface ReviewDetail {
  provider: Provider; repo: string; number: number; title: string; body: string; author: string; state: string; draft: boolean;
  head: string; base: string; url: string; files: ReviewFile[]; comments: ReviewComment[];
  /** Datos que hacen falta para comentar en una línea del diff */
  refs: { sha?: string; baseSha?: string; startSha?: string };
}

const repoOk = (p: Provider, r: string) => !r.split("/").some((s) => s === "." || s === "..") && (p === "github" ? /^[\w.-]+\/[\w.-]+$/.test(r) : /^[\w.-]+(\/[\w.-]+)+$/.test(r));
const checkArgs = (p: string, repo: string, n: number): Provider => {
  if (p !== "github" && p !== "gitlab") throw new Error("Proveedor no válido");
  if (!repoOk(p, repo)) throw new Error("Repositorio no válido");
  if (!Number.isInteger(n) || n <= 0) throw new Error("Número no válido");
  return p;
};

async function api<T>(provider: Provider, p: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const gh = provider === "github";
  const base = gh ? GH() : (await gitlabBase()) + "/api/v4";
  const token = gh ? await githubToken() : await gitlabToken();
  if (opts.method && opts.method !== "GET" && !token) throw new Error(`Para escribir en ${gh ? "GitHub" : "GitLab"} hace falta conectar tu cuenta (paleta → Conectar cuentas)`);
  const headers: Record<string, string> = { "user-agent": "kern", ...(gh ? { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) } : token ? { "private-token": token } : {}) };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(base + p, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${gh ? "GitHub" : "GitLab"} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (r.status === 204 ? {} : await r.json()) as T;
}

/** Los diffs de GitLab no llevan cabecera; la añadimos para que todos los parches tengan el mismo formato */
export const withHeader = (p: ReviewFile) => (p.patch.startsWith("@@") ? `--- a/${p.oldPath ?? p.path}\n+++ b/${p.path}\n${p.patch}` : p.patch);

export async function reviewDetail(provider: string, repo: string, number: number): Promise<ReviewDetail> {
  const pv = checkArgs(provider, repo, number);
  if (pv === "github") {
    const [pr, files, issueC, reviewC] = await Promise.all([
      api<any>(pv, `/repos/${repo}/pulls/${number}`),
      api<any[]>(pv, `/repos/${repo}/pulls/${number}/files?per_page=100`),
      api<any[]>(pv, `/repos/${repo}/issues/${number}/comments?per_page=100`),
      api<any[]>(pv, `/repos/${repo}/pulls/${number}/comments?per_page=100`),
    ]);
    const comments: ReviewComment[] = [
      ...issueC.map((c) => ({ id: "i" + c.id, author: c.user?.login ?? "", body: c.body ?? "", createdAt: c.created_at, url: c.html_url })),
      ...reviewC.map((c) => ({ id: "r" + c.id, author: c.user?.login ?? "", body: c.body ?? "", createdAt: c.created_at, path: c.path, line: c.line ?? c.original_line ?? undefined, url: c.html_url })),
    ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      provider: pv, repo, number, title: pr.title, body: pr.body ?? "", author: pr.user?.login ?? "", state: pr.merged ? "merged" : pr.state, draft: !!pr.draft,
      head: pr.head?.ref ?? "", base: pr.base?.ref ?? "", url: pr.html_url,
      files: files.map((f) => ({ path: f.filename, oldPath: f.previous_filename, status: f.status, additions: f.additions ?? 0, deletions: f.deletions ?? 0, patch: f.patch ?? "" })),
      comments, refs: { sha: pr.head?.sha },
    };
  }
  const id = encodeURIComponent(repo);
  const [mr, ch, notes] = await Promise.all([
    api<any>(pv, `/projects/${id}/merge_requests/${number}`),
    api<any>(pv, `/projects/${id}/merge_requests/${number}/changes`),
    api<any[]>(pv, `/projects/${id}/merge_requests/${number}/notes?per_page=100&sort=asc`),
  ]);
  const count = (d: string, ch: string) => d.split("\n").filter((l) => l.startsWith(ch) && !l.startsWith(ch.repeat(3))).length;
  return {
    provider: pv, repo, number, title: mr.title, body: mr.description ?? "", author: mr.author?.username ?? "", state: mr.state, draft: !!(mr.draft ?? mr.work_in_progress),
    head: mr.source_branch ?? "", base: mr.target_branch ?? "", url: mr.web_url,
    files: (ch.changes ?? []).map((f: any) => ({ path: f.new_path, oldPath: f.old_path, status: f.new_file ? "added" : f.deleted_file ? "removed" : f.renamed_file ? "renamed" : "modified", additions: count(f.diff ?? "", "+"), deletions: count(f.diff ?? "", "-"), patch: f.diff ?? "" })),
    comments: notes.filter((n) => !n.system).map((n) => ({ id: "n" + n.id, author: n.author?.username ?? "", body: n.body ?? "", createdAt: n.created_at, path: n.position?.new_path, line: n.position?.new_line ?? undefined })),
    refs: { sha: mr.diff_refs?.head_sha ?? mr.sha, baseSha: mr.diff_refs?.base_sha, startSha: mr.diff_refs?.start_sha },
  };
}

export async function postComment(provider: string, repo: string, number: number, body: string, at?: { path: string; line: number; sha?: string; baseSha?: string; startSha?: string }) {
  const pv = checkArgs(provider, repo, number);
  const text = String(body ?? "").trim();
  if (!text) throw new Error("Escribe el comentario");
  if (text.length > 20000) throw new Error("El comentario es demasiado largo");
  if (at && (!at.path || !Number.isInteger(at.line) || at.line <= 0)) throw new Error("Línea no válida");
  if (pv === "github") {
    if (!at) await api(pv, `/repos/${repo}/issues/${number}/comments`, { method: "POST", body: { body: text } });
    else {
      if (!at.sha) throw new Error("Falta el commit del PR");
      await api(pv, `/repos/${repo}/pulls/${number}/comments`, { method: "POST", body: { body: text, commit_id: at.sha, path: at.path, line: at.line, side: "RIGHT" } });
    }
  } else {
    const id = encodeURIComponent(repo);
    if (!at) await api(pv, `/projects/${id}/merge_requests/${number}/notes`, { method: "POST", body: { body: text } });
    else await api(pv, `/projects/${id}/merge_requests/${number}/discussions`, { method: "POST", body: { body: text, position: { position_type: "text", base_sha: at.baseSha, start_sha: at.startSha, head_sha: at.sha, new_path: at.path, old_path: at.path, new_line: at.line } } });
  }
  return { ok: true };
}

/** GitHub: APPROVE, REQUEST_CHANGES o COMMENT. GitLab: solo aprobar. */
export async function submitReview(provider: string, repo: string, number: number, event: string, body = "") {
  const pv = checkArgs(provider, repo, number);
  if (pv === "github") {
    if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) throw new Error("Tipo de revisión no válido");
    if (event !== "APPROVE" && !body.trim()) throw new Error("Escribe un comentario para esa revisión");
    await api(pv, `/repos/${repo}/pulls/${number}/reviews`, { method: "POST", body: { event, ...(body.trim() ? { body: body.trim() } : {}) } });
  } else {
    if (event !== "APPROVE") throw new Error("GitLab solo permite aprobar desde aquí; usa un comentario para pedir cambios");
    await api(pv, `/projects/${encodeURIComponent(repo)}/merge_requests/${number}/approve`, { method: "POST", body: {} });
    if (body.trim()) await postComment(pv, repo, number, body);
  }
  return { ok: true };
}
