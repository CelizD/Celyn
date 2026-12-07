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
    <div class="tree" style="flex:1;overflow:auto;padding:4px 0"></div>`;
  const root = el.querySelector<HTMLInputElement>(".root")!;
  const tree = el.querySelector<HTMLElement>(".tree")!;
  root.value = props.root ?? "~";
  let parent = "";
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
      row.style.cssText = `padding:2px 8px 2px ${8 + depth * 16}px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`;
      const isOpen = e.dir && open.has(e.path);
      row.innerHTML = `${icon(e.dir ? (isOpen ? "chevDown" : "chevRight") : "file", 14)} ${icon(e.dir ? "folder" : "file", 14)} <span>${esc(e.name)}</span>`;
      if (!e.dir) row.firstElementChild!.setAttribute("style", "visibility:hidden");
      row.onmouseenter = () => (row.style.background = "var(--accent-soft)");
      row.onmouseleave = () => (row.style.background = "");
      container.append(row);
      const kids = document.createElement("div");
      container.append(kids);
      if (e.dir) {
        row.onclick = () => { open.has(e.path) ? open.delete(e.path) : open.add(e.path); props.open = [...open]; onChange(); render(container, p, depth); };
        if (isOpen) render(kids, e.path, depth + 1);
      } else row.ondblclick = () => openFile(e.path);
    }
    if (j.truncated) container.append(Object.assign(document.createElement("div"), { textContent: "… (lista recortada)", style: "padding:2px 10px;color:var(--dim)" }));
  };

  const load = () => render(tree, root.value || "~", 0);
  root.onkeydown = (e) => { if (e.key === "Enter") { props.root = root.value; onChange(); load(); } e.stopPropagation(); };
  (el.querySelector(".up") as HTMLElement).onclick = () => { root.value = parent; props.root = parent; onChange(); load(); };
  (el.querySelector(".refresh") as HTMLElement).onclick = load;
  load();
  return { el, focus: () => root.focus() };
}
