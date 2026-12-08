import { askText, askConfirm } from "../dialogs";
// Revisión de un PR (GitHub) o MR (GitLab): archivos cambiados, diff con comentarios en línea y acciones de revisión.
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
interface File { path: string; oldPath?: string; status: string; additions: number; deletions: number; patch: string }
interface Comment { id: string; author: string; body: string; createdAt: string; path?: string; line?: number; url?: string }
interface Detail { provider: string; repo: string; number: number; title: string; body: string; author: string; state: string; draft: boolean; head: string; base: string; url: string; files: File[]; comments: Comment[]; refs: { sha?: string; baseSha?: string; startSha?: string } }

/** Numera las líneas de un parche: cada línea con su número en el archivo nuevo (si existe) */
export function numberPatch(patch: string): { kind: "hdr" | "add" | "del" | "ctx"; text: string; newLine?: number }[] {
  const out: { kind: "hdr" | "add" | "del" | "ctx"; text: string; newLine?: number }[] = [];
  let n = 0, inHunk = false;
  for (const l of patch.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = +h[1]; inHunk = true; out.push({ kind: "hdr", text: l }); continue; }
    if (!inHunk) continue;
    if (l.startsWith("+")) out.push({ kind: "add", text: l.slice(1), newLine: n++ });
    else if (l.startsWith("-")) out.push({ kind: "del", text: l.slice(1) });
    else if (l.startsWith("\\")) continue;
    else if (l === "" ) continue;
    else out.push({ kind: "ctx", text: l.slice(1), newLine: n++ });
  }
  return out;
}

async function call(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "error");
  return j;
}

export function createReview(props: Record<string, any>, onChange: () => void, toast: (m: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div class="head" style="padding:8px 10px;border-bottom:1px solid var(--border)"></div>
    <div style="display:flex;gap:6px;padding:6px 10px;border-bottom:1px solid var(--border);flex-wrap:wrap">
      <button class="web">${withIcon("link", "Abrir en la web", 14)}</button>
      <button class="cm">Comentar</button><button class="ap">Aprobar</button><button class="rc">Pedir cambios</button>
      <button class="rf" title="Actualizar" aria-label="Actualizar">${icon("refresh", 15)}</button>
    </div>
    <div class="msg" style="padding:3px 10px;color:var(--danger);display:none;white-space:pre-wrap"></div>
    <div style="display:flex;flex:1;min-height:0">
      <div class="files" style="width:32%;min-width:170px;overflow:auto;border-right:1px solid var(--border)"></div>
      <div style="flex:1;min-width:0;overflow:auto" class="main"><div class="diff" style="font:12px/1.5 ui-monospace,monospace"></div><div class="conv" style="padding:8px 12px;border-top:1px solid var(--border)"></div></div>
    </div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const head = q(".head"), filesEl = q(".files"), diffEl = q(".diff"), conv = q(".conv"), msg = q(".msg");
  let d: Detail | null = null, sel = props.file ?? "", text = "";

  const fail = (e: unknown) => { msg.style.display = "block"; msg.textContent = (e as Error).message; };
  const label = (s: string) => ({ added: "A", removed: "D", modified: "M", renamed: "R", changed: "M" } as Record<string, string>)[s] ?? "M";
  const inlineFor = (path: string, line: number) => (d?.comments ?? []).filter((c) => c.path === path && c.line === line);

  const commentHtml = (c: Comment) => `<div style="border:1px solid var(--border);border-radius:8px;padding:6px 10px;margin:4px 0;background:var(--panel);font:13px var(--sans)"><b>${esc(c.author)}</b> <span style="color:var(--dim);font-size:12px">${esc(c.createdAt.slice(0, 10))}</span><div style="white-space:pre-wrap">${esc(c.body)}</div></div>`;

  const drawDiff = () => {
    const f = d?.files.find((x) => x.path === sel);
    if (!d || !f) { diffEl.innerHTML = `<div style="padding:10px;color:var(--dim)">Elige un archivo.</div>`; return; }
    if (!f.patch) { diffEl.innerHTML = `<div style="padding:10px;color:var(--dim)">Sin diff de texto (archivo binario o demasiado grande).</div>`; return; }
    diffEl.replaceChildren();
    for (const l of numberPatch(f.patch)) {
      const row = document.createElement("div");
      const color = l.kind === "add" ? "var(--ok)" : l.kind === "del" ? "var(--danger)" : l.kind === "hdr" ? "var(--accent)" : "inherit";
      const bg = l.kind === "add" ? "color-mix(in srgb,var(--ok) 12%,transparent)" : l.kind === "del" ? "color-mix(in srgb,var(--danger) 12%,transparent)" : l.kind === "hdr" ? "var(--panel-2)" : "transparent";
      row.className = "dl"; if (l.newLine) row.dataset.line = String(l.newLine);
      row.style.cssText = `display:flex;color:${color};background:${bg}`;
      row.innerHTML = `<span class="add" title="Comentar esta línea" style="width:44px;flex:none;text-align:right;padding-right:8px;color:var(--dim);cursor:${l.newLine ? "pointer" : "default"};user-select:none">${l.newLine ? `<span class="n">${l.newLine}</span>` : ""}</span><span style="white-space:pre;padding-right:12px">${l.kind === "add" ? "+ " : l.kind === "del" ? "- " : l.kind === "ctx" ? "  " : ""}${esc(l.text) || " "}</span>`;
      if (l.newLine) row.querySelector<HTMLElement>(".add")!.onclick = () => commentOnLine(f.path, l.newLine!);
      diffEl.append(row);
      if (l.newLine) for (const c of inlineFor(f.path, l.newLine)) { const b = document.createElement("div"); b.style.cssText = "padding:0 12px 0 52px;color:var(--text)"; b.innerHTML = commentHtml(c); diffEl.append(b); }
    }
  };

  const draw = () => {
    if (!d) return;
    head.innerHTML = `<div style="font:600 15px var(--serif)">${esc(d.title)} <span style="color:var(--dim);font:13px var(--sans)">#${d.number}</span></div>
      <div style="color:var(--dim);margin-top:2px">${dot(d.state === "open" || d.state === "opened" ? "ok" : d.state === "merged" ? "run" : "idle")} ${esc(d.state)}${d.draft ? " (borrador)" : ""} · ${esc(d.author)} · ${esc(d.head)} → ${esc(d.base)} · ${d.files.length} archivo(s), +${d.files.reduce((a, f) => a + f.additions, 0)} −${d.files.reduce((a, f) => a + f.deletions, 0)}</div>
      ${d.body ? `<div style="margin-top:6px;white-space:pre-wrap;max-height:90px;overflow:auto">${esc(d.body)}</div>` : ""}`;
    filesEl.innerHTML = d.files.map((f) => `<div class="f" data-p="${esc(f.path)}" style="display:flex;gap:6px;padding:3px 10px;cursor:pointer;${f.path === sel ? "background:var(--accent-soft)" : ""}"><span style="color:var(--warn);width:12px">${label(f.status)}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(f.path)}">${esc(f.path)}</span><span style="color:var(--ok)">+${f.additions}</span><span style="color:var(--danger)">−${f.deletions}</span></div>`).join("") || `<div style="padding:10px;color:var(--dim)">Sin archivos.</div>`;
    filesEl.querySelectorAll<HTMLElement>(".f").forEach((r) => (r.onclick = () => { sel = r.dataset.p!; props.file = sel; onChange(); draw(); }));
    const general = d.comments.filter((c) => !c.path);
    conv.innerHTML = `<div style="color:var(--accent);margin-bottom:4px">Conversación (${general.length})</div>` + (general.map(commentHtml).join("") || `<div style="color:var(--dim)">Sin comentarios.</div>`);
    drawDiff();
    text = d.title + "\n" + d.body + "\n" + d.comments.map((c) => c.body).join("\n");
  };

  const load = async () => {
    msg.style.display = "none";
    try {
      d = await call(`/api/review?provider=${props.provider}&repo=${encodeURIComponent(props.repo)}&number=${props.number}`);
      if (!d!.files.some((f) => f.path === sel)) sel = d!.files[0]?.path ?? "";
      draw();
    } catch (e) { fail(e); }
  };
  const publish = async (what: string, run: () => Promise<unknown>) => {
    if (!await askConfirm(`${what}\n\nSe publicará en ${props.provider === "github" ? "GitHub" : "GitLab"} con tu cuenta conectada. ¿Continuar?`)) return;
    try { msg.style.display = "none"; await run(); toast("Publicado"); await load(); } catch (e) { fail(e); }
  };
  const base = () => ({ provider: props.provider, repo: props.repo, number: props.number });
  const commentOnLine = async (path: string, line: number) => {
    const body = await askText(`Comentario en ${path}:${line}`); if (!body?.trim()) return;
    void publish(`Comentar la línea ${line} de ${path}`, () => call("/api/review/comment", { ...base(), body, path, line, ...d!.refs }));
  };
  q(".web").addEventListener("click", () => { if (d) window.open(d.url, "_blank", "noopener"); });
  q(".cm").addEventListener("click", async () => { const b = await askText("Comentario para la conversación"); if (b?.trim()) void publish("Comentar el " + (props.provider === "github" ? "PR" : "MR"), () => call("/api/review/comment", { ...base(), body: b })); });
  q(".ap").addEventListener("click", async () => { const b = await askText("Comentario opcional con la aprobación", "") ?? null; if (b !== null) void publish("Aprobar", () => call("/api/review/submit", { ...base(), event: "APPROVE", body: b })); });
  const rc = q<HTMLButtonElement>(".rc");
  if (props.provider !== "github") rc.style.display = "none";
  rc.addEventListener("click", async () => { const b = await askText("¿Qué hay que cambiar?"); if (b?.trim()) void publish("Pedir cambios", () => call("/api/review/submit", { ...base(), event: "REQUEST_CHANGES", body: b })); });
  q(".rf").addEventListener("click", load);
  void load();
  return { el, searchText: () => text };
}
