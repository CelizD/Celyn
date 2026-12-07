import { Canvas } from "./canvas";
import { Panel } from "./panel";
import { Palette, fuzzy, type Action } from "./palette";
import { createTerminal } from "./panels/terminal";
import { createNotes } from "./panels/notes";
import { createEditor } from "./panels/editor";
import { createGit } from "./panels/git";
import { createZone } from "./panels/zone";
import { Minimap } from "./minimap";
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

// ---- zones: members are panels whose center lies inside the zone rect ----
let dragMembers: Panel[] = [];
const membersOf = (z: Panel) =>
  [...panels.values()].filter((p) => {
    if (p === z || p.state.type === "zone") return false;
    const cx = p.state.x + p.state.w / 2, cy = p.state.y + p.state.h / 2;
    return cx >= z.state.x && cx <= z.state.x + z.state.w && cy >= z.state.y && cy <= z.state.y + z.state.h;
  });
const syncCollapsed = () => {
  panels.forEach((p) => (p.el.style.display = ""));
  panels.forEach((z) => { if (z.state.type === "zone" && z.state.props.collapsed) membersOf(z).forEach((p) => (p.el.style.display = "none")); });
};

function addPanel(st: PanelState) {
  const p = new Panel(st, canvas, {
    onChange: persist,
    onDragStart: (pp) => { dragMembers = pp.state.type === "zone" ? membersOf(pp) : []; },
    onMove: (pp, dx, dy) => { if (pp.state.type === "zone") dragMembers.forEach((m) => { m.state.x += dx; m.state.y += dy; m.layout(); }); },
    onCollapse: syncCollapsed,
    onFocus: (pp) => pp.content?.focus?.(),
    onClose: (pp) => { pp.content?.dispose?.(); pp.el.remove(); panels.delete(pp.state.id); persist(); },
  });
  const c =
    st.type === "terminal" ? createTerminal(st.id) :
    st.type === "notes" ? createNotes(st.props, persist) :
    st.type === "git" ? createGit(st.props, persist) :
    st.type === "zone" ? createZone() :
    createEditor(st.props, persist, (t) => { p.setTitle(t); persist(); });
  p.mount(c);
  canvas.world.append(p.el);
  panels.set(st.id, p);
  return p;
}

function newPanel(type: PanelType, props: Record<string, any> = {}, title?: string) {
  const w = type === "terminal" ? 640 : type === "zone" ? 900 : 480, h = type === "terminal" ? 400 : type === "zone" ? 600 : 360;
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
  syncCollapsed();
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
    { label: "Nuevo panel de git", run: () => newPanel("git", { cwd: "~" }, "git") },
    { label: "Nueva zona", run: () => { const n = prompt("Nombre de la zona", "zona"); if (n) newPanel("zone", {}, n); } },
    { label: "Modo focus (alternar)", hint: bindingLabel("focus"), run: toggleFocus },
    { label: "Minimapa (alternar)", hint: bindingLabel("minimap"), run: () => minimap.toggle() },
    { label: "Configurar atajos…", run: editBindings },
    ...[...panels.values()].filter((p) => p.state.type === "zone").map((z) => ({ label: `Ir a zona: ${z.state.title}`, run: () => { canvas.fit([z.state]); } })),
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

// ---- focus mode ----
let savedView: { x: number; y: number; zoom: number } | null = null;
function toggleFocus() {
  if (document.body.classList.contains("focus-mode")) {
    document.body.classList.remove("focus-mode");
    if (savedView) canvas.set(savedView.x, savedView.y, savedView.zoom);
    savedView = null;
    return;
  }
  const p = document.querySelector<HTMLElement>(".panel.focused");
  const panel = p && panels.get(p.dataset.id!);
  if (!panel) return;
  savedView = { x: canvas.x, y: canvas.y, zoom: canvas.zoom };
  document.body.classList.add("focus-mode");
  canvas.fit([panel.state]);
  panel.content?.onResize?.();
}

// ---- configurable keybindings (Ctrl+Shift+<key>) ----
const DEFAULT_KEYS: Record<string, string> = { terminal: "T", notes: "N", editor: "E", git: "G", zone: "Z", focus: "F", minimap: "M" };
const keys: Record<string, string> = { ...DEFAULT_KEYS, ...JSON.parse(localStorage.getItem("kern.keys") ?? "{}") };
const bindingLabel = (a: string) => `Ctrl+Shift+${keys[a]}`;
const commands: Record<string, () => void> = {
  terminal: () => newPanel("terminal"),
  notes: () => newPanel("notes"),
  editor: () => newPanel("editor"),
  git: () => newPanel("git", { cwd: "~" }, "git"),
  zone: () => newPanel("zone", {}, "zona"),
  focus: toggleFocus,
  minimap: () => minimap.toggle(),
};
function editBindings() {
  const r = prompt("Atajos (Ctrl+Shift+letra) como JSON:", JSON.stringify(keys));
  if (!r) return;
  try { Object.assign(keys, JSON.parse(r)); localStorage.setItem("kern.keys", JSON.stringify(keys)); } catch { alert("JSON inválido"); }
}
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return;
  const act = Object.keys(keys).find((a) => keys[a].toLowerCase() === e.key.toLowerCase());
  if (act && commands[act]) { e.preventDefault(); commands[act](); }
  if (e.key === "Escape") return;
});
window.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("focus-mode")) toggleFocus(); });

const minimap = new Minimap(canvas, panels);
new Palette(actions);

(async () => {
  await switchLayout(currentLayout);
  (window as any).kern = { canvas, panels, newPanel, snapshot };
})();
