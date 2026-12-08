import type { PanelContent } from "../panel";
import { diffLines } from "../linediff";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px;font:12px ui-monospace,monospace";

type Row = { l?: string; r?: string; kind: "same" | "chg" | "del" | "add" };
/** Alinea dos textos en filas lado a lado: los bloques de quitadas y añadidas se emparejan */
export function sideBySide(a: string, b: string): Row[] {
  const rows: Row[] = [];
  let dels: string[] = [], adds: string[] = [];
  const flush = () => {
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i++) rows.push({ l: dels[i], r: adds[i], kind: dels[i] !== undefined && adds[i] !== undefined ? "chg" : dels[i] !== undefined ? "del" : "add" });
    dels = []; adds = [];
  };
  for (const d of diffLines(a, b)) {
    if (d.kind === "del") dels.push(d.text); else if (d.kind === "add") adds.push(d.text);
    else { flush(); rows.push({ l: d.text, r: d.text, kind: "same" }); }
  }
  flush();
  return rows;
}

/** Compara dos archivos, o dos ramas/commits de un repositorio, lado a lado */
export function createCompare(props: Record<string, any>, onChange: () => void, toast: (m: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);flex-wrap:wrap;align-items:center">
      <select class="mode" aria-label="Qué comparar" style="${field}"><option value="files">Dos archivos</option><option value="refs">Dos ramas o commits</option></select>
      <input class="repo" aria-label="Carpeta del repositorio" style="flex:1;min-width:120px;${field}" placeholder="repositorio (~/proyecto)">
      <input class="a" aria-label="Lado izquierdo" style="flex:1;min-width:100px;${field}"><input class="b" aria-label="Lado derecho" style="flex:1;min-width:100px;${field}">
      <button class="go">Comparar</button>
    </div>
    <div class="st" style="padding:4px 10px;color:var(--dim)"></div>
    <div class="files" style="max-height:30%;overflow:auto;display:none"></div>
    <div class="view" style="flex:1;overflow:auto;font:12px/1.5 ui-monospace,monospace"></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const mode = q<HTMLSelectElement>(".mode"), repo = q<HTMLInputElement>(".repo"), A = q<HTMLInputElement>(".a"), B = q<HTMLInputElement>(".b"), st = q(".st"), files = q(".files"), view = q(".view");
  mode.value = props.mode ?? "files"; repo.value = props.repo ?? "~"; A.value = props.a ?? ""; B.value = props.b ?? "";
  let text = "";
  const sync = () => {
    const refs = mode.value === "refs";
    repo.style.display = refs ? "" : "none";
    A.placeholder = refs ? "rama o commit (main)" : "archivo izquierdo";
    B.placeholder = refs ? "rama o commit (mi-rama)" : "archivo derecho";
  };
  const save = () => { props.mode = mode.value; props.repo = repo.value; props.a = A.value; props.b = B.value; onChange(); };
  const get = async (url: string) => { const r = await fetch(url); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "error"); return j; };

  const render = (left: string, right: string) => {
    const rows = sideBySide(left, right);
    const bg = { same: "", chg: "background:rgba(214,160,40,.16)", del: "background:rgba(220,70,60,.16)", add: "background:rgba(60,170,90,.16)" };
    const changed = rows.filter((r) => r.kind !== "same").length;
    st.textContent = changed ? `${changed} línea${changed === 1 ? "" : "s"} distinta${changed === 1 ? "" : "s"}` : "Idénticos";
    view.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;min-width:max-content">` + rows.map((r) =>
      `<div class="cl" style="padding:0 8px;white-space:pre;border-right:1px solid var(--border);${r.kind === "same" || r.kind === "add" ? (r.kind === "add" ? "background:var(--code-bg)" : "") : bg[r.kind]}">${r.l === undefined ? " " : esc(r.l) || " "}</div><div class="cr" style="padding:0 8px;white-space:pre;${r.kind === "same" || r.kind === "del" ? (r.kind === "del" ? "background:var(--code-bg)" : "") : bg[r.kind]}">${r.r === undefined ? " " : esc(r.r) || " "}</div>`).join("") + `</div>`;
    text = rows.map((r) => `${r.l ?? ""}\n${r.r ?? ""}`).join("\n");
  };
  const showRef = async (path: string) => {
    const base = `/api/git/show?cwd=${encodeURIComponent(repo.value)}&path=${encodeURIComponent(path)}&ref=`;
    const [l, r] = await Promise.all([get(base + encodeURIComponent(A.value)), get(base + encodeURIComponent(B.value))]);
    render(l.content, r.content);
  };
  const go = async () => {
    save(); view.replaceChildren(); files.style.display = "none"; st.textContent = "Comparando…";
    try {
      if (mode.value === "files") {
        const [l, r] = await Promise.all([get("/api/file?path=" + encodeURIComponent(A.value)), get("/api/file?path=" + encodeURIComponent(B.value))]);
        render(l.content, r.content);
      } else {
        const j = await get(`/api/git/compare?cwd=${encodeURIComponent(repo.value)}&a=${encodeURIComponent(A.value)}&b=${encodeURIComponent(B.value)}`);
        st.textContent = j.files.length ? `${j.files.length} archivo${j.files.length === 1 ? "" : "s"} distinto${j.files.length === 1 ? "" : "s"}; elige uno` : "Las dos ramas tienen el mismo contenido";
        files.style.display = j.files.length ? "block" : "none";
        files.innerHTML = j.files.map((f: any) => `<div class="cf" tabindex="0" data-p="${esc(f.path)}" style="padding:3px 10px;cursor:pointer;border-bottom:1px solid var(--border)"><b style="width:18px;display:inline-block;color:${f.status === "D" ? "var(--danger)" : f.status === "A" ? "var(--ok)" : "var(--warn)"}">${esc(f.status)}</b>${esc(f.path)}</div>`).join("");
        files.querySelectorAll<HTMLElement>(".cf").forEach((n) => { const open = () => showRef(n.dataset.p!).catch((e) => toast("Error: " + e.message)); n.onclick = open; n.onkeydown = (e) => { if (e.key === "Enter") open(); }; });
        text = j.files.map((f: any) => f.path).join("\n");
      }
    } catch (e) { st.textContent = "Error: " + (e as Error).message; }
  };
  q(".go").addEventListener("click", go);
  for (const i of [repo, A, B]) i.addEventListener("keydown", (e) => { if (e.key === "Enter") void go(); });
  mode.addEventListener("change", () => { sync(); save(); });
  sync();
  if (A.value && B.value) void go();
  return { el, searchText: () => text };
}
