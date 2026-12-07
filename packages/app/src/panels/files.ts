import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

interface Ent { name: string; path: string; dir: boolean }

export function createFiles(props: Record<string, any>, onChange: () => void, openFile: (path: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      <button class="up" title="Carpeta superior" aria-label="Carpeta superior">${icon("up", 15)}</button>
      <input class="root" style="flex:1;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px" placeholder="carpeta (~/proyecto)">
      <button class="refresh" title="Actualizar" aria-label="Actualizar">${icon("refresh", 15)}</button>
    </div>
    <div class="tree" tabindex="0" role="tree" aria-label="Archivos" style="flex:1;overflow:auto;padding:4px 0"></div>`;
  const root = el.querySelector<HTMLInputElement>(".root")!;
  const tree = el.querySelector<HTMLElement>(".tree")!;
  root.value = props.root ?? "~";
  let parent = "", cur = "", rowId = 0;
  const uid = Math.random().toString(36).slice(2, 7);
  const open = new Set<string>(props.open ?? []);

  const fetchDir = async (p: string) => {
    const r = await fetch(`/api/fs/list?path=${encodeURIComponent(p)}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return j as { path: string; parent: string; entries: Ent[]; truncated: boolean };
  };

  const render = async (container: HTMLElement, p: string, depth: number) => {
    let j;
    try { j = await fetchDir(p); } catch (e) { container.innerHTML = `<div style="padding:4px 10px;color:var(--danger)">${icon("warn", 14)} ${esc((e as Error).message)}</div>`; return; }
    if (depth === 0) { parent = j.parent; root.value = j.path; props.root = j.path; }
    container.replaceChildren();
    for (const e of j.entries) {
      const row = document.createElement("div");
      row.className = "ft-row";
      row.dataset.path = e.path;
      row.id = "ft-" + uid + "-" + ++rowId; row.setAttribute("role", "treeitem"); row.setAttribute("aria-level", String(depth + 1));
      if (e.dir) row.setAttribute("aria-expanded", String(open.has(e.path)));
      row.style.cssText = `padding:2px 8px 2px ${8 + depth * 16}px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`;
      const isOpen = e.dir && open.has(e.path);
      row.innerHTML = `${icon(e.dir ? (isOpen ? "chevDown" : "chevRight") : "file", 14)} ${icon(e.dir ? "folder" : "file", 14)} <span>${esc(e.name)}</span>`;
      if (!e.dir) row.firstElementChild!.setAttribute("style", "visibility:hidden");
      row.onmouseenter = () => (row.style.background = "var(--accent-soft)");
      row.onmouseleave = () => (row.style.background = "");
      container.append(row);
      const kids = document.createElement("div");
      kids.setAttribute("role", "group");
      container.append(kids);
      if (e.dir) {
        row.onclick = () => { open.has(e.path) ? open.delete(e.path) : open.add(e.path); props.open = [...open]; onChange(); render(container, p, depth); };
        if (isOpen) render(kids, e.path, depth + 1);
      } else row.ondblclick = () => openFile(e.path);
    }
    if (j.truncated) container.append(Object.assign(document.createElement("div"), { textContent: "… (lista recortada)", style: "padding:2px 10px;color:var(--dim)" }));
  };

  // teclado: flechas para moverse, derecha/izquierda abren y cierran carpetas, Intro abre
  const rows = () => [...tree.querySelectorAll<HTMLElement>(".ft-row")];
  const mark = () => {
    for (const r of rows()) { const on = r.dataset.path === cur; r.classList.toggle("ft-cur", on); r.setAttribute("aria-selected", String(on)); if (on) tree.setAttribute("aria-activedescendant", r.id); }
  };
  new MutationObserver(mark).observe(tree, { childList: true, subtree: true });
  tree.addEventListener("click", (e) => { const r = (e.target as HTMLElement).closest<HTMLElement>(".ft-row"); if (r) { cur = r.dataset.path!; mark(); } });
  tree.addEventListener("keydown", (e) => {
    const list = rows(); if (!list.length) return;
    let i = list.findIndex((r) => r.dataset.path === cur);
    const row = list[i];
    const isDir = (r?: HTMLElement) => r?.hasAttribute("aria-expanded");
    if (e.key === "ArrowDown") i = Math.min(list.length - 1, i + 1);
    else if (e.key === "ArrowUp") i = Math.max(0, i - 1);
    else if (e.key === "Home") i = 0;
    else if (e.key === "End") i = list.length - 1;
    else if (e.key === "ArrowRight" && isDir(row)) { if (row.getAttribute("aria-expanded") === "false") row.click(); else i = Math.min(list.length - 1, i + 1); }
    else if (e.key === "ArrowLeft" && row) {
      if (isDir(row) && row.getAttribute("aria-expanded") === "true") row.click();
      else { const lvl = +row.getAttribute("aria-level")!; for (let k = i - 1; k >= 0; k--) if (+list[k].getAttribute("aria-level")! < lvl) { i = k; break; } }
    } else if ((e.key === "Enter" || e.key === " ") && row) { if (isDir(row)) row.click(); else openFile(row.dataset.path!); }
    else return;
    e.preventDefault(); e.stopPropagation();
    if (i < 0) i = 0;
    cur = list[i].dataset.path!; mark(); list[i].scrollIntoView({ block: "nearest" });
  });
  tree.addEventListener("focus", () => { if (!cur) { const f = rows()[0]; if (f) { cur = f.dataset.path!; mark(); } } });

  const load = () => render(tree, root.value || "~", 0);
  root.onkeydown = (e) => { if (e.key === "Enter") { props.root = root.value; onChange(); load(); } e.stopPropagation(); };
  (el.querySelector(".up") as HTMLElement).onclick = () => { root.value = parent; props.root = parent; onChange(); load(); };
  (el.querySelector(".refresh") as HTMLElement).onclick = load;
  load();
  return { el, focus: () => root.focus() };
}
