import type { PanelContent } from "../panel";
import { icon } from "../icons";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px";
interface Task { id: string; text: string; done: boolean; src?: string; created: number }

/** Tareas del proyecto: casillas guardadas en el daemon por carpeta, con opción de traer los TODO del código */
export function createTasks(props: Record<string, any>, onChange: () => void, toast: (m: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);flex-wrap:wrap">
      <input class="dir" aria-label="Carpeta del proyecto" style="flex:1;min-width:140px;${field}" placeholder="carpeta del proyecto (~/proyecto)">
      <button class="imp" title="Traer los TODO y FIXME del código como tareas">Importar TODO</button><button class="clr" title="Quitar las tareas hechas">Quitar hechas</button>
    </div>
    <div class="st" style="padding:4px 10px;color:var(--dim)"></div>
    <div class="list" style="flex:1;overflow:auto" role="list"></div>
    <div style="display:flex;gap:6px;padding:6px;border-top:1px solid var(--border)"><input class="new" aria-label="Nueva tarea" style="flex:1;${field}" placeholder="Nueva tarea y Enter"><button class="add">Añadir</button></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const dir = q<HTMLInputElement>(".dir"), list = q(".list"), st = q(".st"), nw = q<HTMLInputElement>(".new");
  dir.value = props.dir ?? "~";
  let tasks: Task[] = [], timer: ReturnType<typeof setTimeout> | undefined;
  const url = () => "/api/tasks?dir=" + encodeURIComponent(dir.value);
  const save = () => { clearTimeout(timer); timer = setTimeout(() => fetch(url(), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ tasks }) }).catch(() => toast("No se pudieron guardar las tareas")), 250); };
  const draw = () => {
    const open = tasks.filter((t) => !t.done).length;
    st.textContent = tasks.length ? `${open} pendiente${open === 1 ? "" : "s"} de ${tasks.length}` : "Sin tareas. Escribe una abajo o importa los TODO del código.";
    list.replaceChildren(...tasks.map((t) => {
      const r = document.createElement("div");
      r.setAttribute("role", "listitem");
      r.style.cssText = "display:flex;gap:8px;align-items:center;padding:4px 10px;border-bottom:1px solid var(--border)";
      r.innerHTML = `<input type="checkbox" aria-label="Hecha: ${esc(t.text)}" ${t.done ? "checked" : ""}><span style="flex:1;${t.done ? "text-decoration:line-through;color:var(--dim)" : ""}">${esc(t.text)}${t.src ? ` <span style="color:var(--dim);font-size:11px">${esc(t.src)}</span>` : ""}</span><button class="del" aria-label="Quitar tarea" title="Quitar">${icon("close", 13)}</button>`;
      r.querySelector("input")!.addEventListener("change", (e) => { t.done = (e.target as HTMLInputElement).checked; draw(); save(); });
      r.querySelector(".del")!.addEventListener("click", () => { tasks = tasks.filter((x) => x !== t); draw(); save(); });
      return r;
    }));
  };
  const load = async () => {
    props.dir = dir.value; if (dir.value && dir.value !== "~") localStorage.setItem("kern.repo", dir.value); onChange();
    try { tasks = (await (await fetch(url())).json()).tasks ?? []; } catch { tasks = []; }
    draw();
  };
  const add = (text: string, src?: string) => { text = text.trim(); if (!text || tasks.some((t) => t.text === text && t.src === src)) return false; tasks.push({ id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), text, done: false, ...(src ? { src } : {}), created: Date.now() }); return true; };
  const addNew = () => { if (add(nw.value)) { nw.value = ""; draw(); save(); } };
  q(".add").addEventListener("click", addNew);
  nw.addEventListener("keydown", (e) => { if (e.key === "Enter") addNew(); });
  dir.addEventListener("keydown", (e) => { if (e.key === "Enter") void load(); });
  dir.addEventListener("change", () => void load());
  q(".clr").addEventListener("click", () => { tasks = tasks.filter((t) => !t.done); draw(); save(); });
  q(".imp").addEventListener("click", async () => {
    try {
      const j = await (await fetch("/api/todos?cwd=" + encodeURIComponent(dir.value))).json();
      if (j.error) throw new Error(j.error);
      let n = 0; for (const i of j.items ?? []) if (add(`${i.kind}: ${i.text || "(sin texto)"}`, `${i.file}:${i.line}`)) n++;
      draw(); save(); toast(n ? `${n} tarea${n === 1 ? "" : "s"} importada${n === 1 ? "" : "s"}` : "No hay TODO nuevos");
    } catch (e) { toast("Error: " + (e as Error).message); }
  });
  void load();
  return { el, focus() { nw.focus(); }, searchText: () => tasks.map((t) => t.text).join("\n") };
}
