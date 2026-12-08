import { askConfirm } from "../dialogs";
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const fmt = (t: number) => new Date(t).toLocaleString();

interface Deps { label: (sessionId: string) => string | undefined; goTo: (sessionId: string) => boolean; toast: (m: string) => void }

export function createHistory(props: Record<string, any>, onChange: () => void, deps: Deps): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      <input class="q" style="flex:1;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px" placeholder="Buscar en todo lo que se ha escrito en las terminales…">
      <button class="go">Buscar</button>
    </div>
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);align-items:center">
      <select class="sess" aria-label="Sesión de terminal" style="flex:1;background:var(--code-bg);border:1px solid var(--border);border-radius:8px;padding:3px"></select>
      <button class="txt">${withIcon("download", ".txt", 14)}</button><button class="json">${withIcon("download", ".json", 14)}</button><button class="md" title="Markdown listo para pegar en una incidencia">${withIcon("download", ".md", 14)}</button><button class="clr" title="Borrar el historial de la sesión elegida (o todo)" aria-label="Borrar historial">${icon("trash", 15)}</button>
    </div>
    <div class="res" style="flex:1;overflow:auto"></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const input = q<HTMLInputElement>(".q"), sess = q<HTMLSelectElement>(".sess"), res = q(".res");
  input.value = props.q ?? "";
  const name = (id: string) => deps.label(id) ?? `sesión ${id.slice(0, 8)}`;

  const loadSessions = async () => {
    const j = await (await fetch("/api/history/sessions")).json();
    sess.innerHTML = `<option value="">Todas las sesiones</option>` + j.sessions.map((s: any) => `<option value="${esc(s.id)}">${esc(name(s.id))} · ${fmt(s.last)}</option>`).join("");
  };
  const search = async () => {
    props.q = input.value; onChange();
    if (!input.value.trim()) { res.innerHTML = `<div style="padding:10px;color:var(--dim)">Escribe algo para buscar. Todo lo que muestran tus terminales se guarda (con hora) en tu equipo.</div>`; return; }
    const j = await (await fetch(`/api/history/search?q=${encodeURIComponent(input.value)}`)).json();
    const hits = j.hits.filter((h: any) => !sess.value || h.id === sess.value);
    res.replaceChildren();
    if (!hits.length) res.innerHTML = `<div style="padding:10px;color:var(--dim)">Sin resultados</div>`;
    for (const h of hits) {
      const d = document.createElement("div");
      d.className = "hit";
      d.style.cssText = "padding:5px 10px;border-bottom:1px solid var(--panel-2);cursor:pointer";
      d.innerHTML = `<div style="color:var(--dim);font-size:11.5px">${fmt(h.t)} · ${esc(name(h.id))}</div><div style="font:12px ui-monospace,monospace;white-space:pre-wrap;word-break:break-all">${esc(h.text)}</div>`;
      d.onclick = () => { if (!deps.goTo(h.id)) deps.toast("Esa terminal ya no está abierta"); };
      res.append(d);
    }
  };
  const download = (fmtName: "txt" | "json" | "md") => {
    if (!sess.value) { deps.toast("Elige una sesión para exportar"); return; }
    const a = document.createElement("a");
    a.href = `/api/history/export?id=${encodeURIComponent(sess.value)}&format=${fmtName}`;
    a.download = `kern-${sess.value}.${fmtName}`;
    a.click();
  };
  q(".go").onclick = search;
  input.onkeydown = (e) => { if (e.key === "Enter") search(); e.stopPropagation(); };
  q(".txt").onclick = () => download("txt");
  q(".json").onclick = () => download("json");
  q(".md").onclick = () => download("md");
  q(".clr").onclick = async () => {
    const what = sess.value ? `el historial de «${name(sess.value)}»` : "TODO el historial de terminales";
    if (!await askConfirm(`¿Borrar ${what}?`)) return;
    const r = await fetch("/api/history/clear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sess.value ? { id: sess.value } : {}) });
    deps.toast(r.ok ? "Historial borrado" : "No se pudo borrar");
    await loadSessions(); search();
  };
  loadSessions().then(search);
  return { el, focus: () => input.focus() };
}
