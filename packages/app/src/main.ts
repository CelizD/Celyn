import { Canvas } from "./canvas";
import { Panel } from "./panel";
import { Palette, fuzzy, type Action } from "./palette";
import { createTerminal } from "./panels/terminal";
import { createNotes } from "./panels/notes";
import { createEditor } from "./panels/editor";
import { uid, saveLayout, loadLayout, listLayouts, type Layout, type PanelState, type PanelType } from "./state";

const canvas = new Canvas();
const panels = new Map<string, Panel>();
let currentLayout = localStorage.getItem("kern.layout") ?? "default";
let timer: number | undefined;

const snapshot = (): Layout => ({
  panels: [...panels.values()].map((p) => p.state),
  view: { x: canvas.x, y: canvas.y, zoom: canvas.zoom },
});
const persist = () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => saveLayout(currentLayout, snapshot()), 300);
};
canvas.onChange = persist;

function addPanel(st: PanelState) {
  const p = new Panel(st, canvas, {
    onChange: persist,
    onFocus: (pp) => pp.content?.focus?.(),
    onClose: (pp) => { pp.content?.dispose?.(); pp.el.remove(); panels.delete(pp.state.id); persist(); },
  });
  const c =
    st.type === "terminal" ? createTerminal(st.id) :
    st.type === "notes" ? createNotes(st.props, persist) :
    createEditor(st.props, persist, (t) => { p.setTitle(t); persist(); });
  p.mount(c);
  canvas.world.append(p.el);
  panels.set(st.id, p);
  return p;
}

function newPanel(type: PanelType, props: Record<string, any> = {}, title?: string) {
  const w = type === "terminal" ? 640 : 480, h = type === "terminal" ? 400 : 360;
  const c = canvas.toWorld(window.innerWidth / 2, window.innerHeight / 2);
  const off = panels.size * 24;
  const p = addPanel({ id: uid(), type, x: c.x - w / 2 + off, y: c.y - h / 2 + off, w, h, title: title ?? type, props });
  p.focus();
  persist();
}

async function applyLayout(l: Layout) {
  panels.forEach((p) => { p.content?.dispose?.(); p.el.remove(); });
  panels.clear();
  l.panels.forEach(addPanel);
  canvas.set(l.view.x, l.view.y, l.view.zoom);
}

async function switchLayout(name: string) {
  currentLayout = name;
  localStorage.setItem("kern.layout", name);
  const l = await loadLayout(name);
  if (l) await applyLayout(l);
  else await applyLayout({ panels: [], view: { x: 0, y: 0, zoom: 1 } });
}

async function actions(q: string): Promise<Action[]> {
  const base: Action[] = [
    { label: "Nueva terminal", run: () => newPanel("terminal") },
    { label: "Nueva nota", run: () => newPanel("notes") },
    { label: "Nuevo editor", run: () => newPanel("editor") },
    { label: "Abrir archivo en editor…", run: () => { const p = prompt("Ruta del archivo"); if (p) newPanel("editor", { path: p }, p.split("/").pop()); } },
    { label: "Guardar layout como…", run: async () => { const n = prompt("Nombre del layout"); if (n) { currentLayout = n; localStorage.setItem("kern.layout", n); await saveLayout(n, snapshot()); } } },
    { label: "Zoom para ver todo", run: () => canvas.fit([...panels.values()].map((p) => p.state)) },
    { label: "Zoom 100%", run: () => canvas.zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1) },
  ];
  for (const n of await listLayouts()) base.push({ label: `Cargar layout: ${n}`, run: () => switchLayout(n) });
  for (const p of panels.values()) base.push({ label: `Ir a: ${p.state.title}`, hint: p.state.type, run: () => { canvas.centerOn(p.state.x, p.state.y, p.state.w, p.state.h); p.focus(); } });
  if (!q) return base;
  const res = base.filter((a) => fuzzy(q, a.label));
  // unified search over panel content
  for (const p of panels.values()) {
    const t = p.content?.searchText?.() ?? "";
    const i = t.toLowerCase().indexOf(q.toLowerCase());
    if (i >= 0) res.push({ label: `Contenido en ${p.state.title}`, hint: t.slice(Math.max(0, i - 20), i + 40).replace(/\s+/g, " "), run: () => { canvas.centerOn(p.state.x, p.state.y, p.state.w, p.state.h); p.focus(); } });
  }
  return res;
}

new Palette(actions);

(async () => {
  await switchLayout(currentLayout);
  (window as any).kern = { canvas, panels, newPanel, snapshot };
})();
