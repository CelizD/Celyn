import type { Action } from "./palette";
import type { Canvas } from "./canvas";
import type { Panel } from "./panel";
import { BACKDROPS, getBackdrop, setBackdrop, imageAvailable } from "./backdrop";
import { getContrast, setContrast, onTheme } from "./theme";
import { icon, PANEL_ICON } from "./icons";
import { AGENT_STATE, type AgentStatus } from "./agentstate";

interface Deps {
  canvas: Canvas;
  panels: Map<string, Panel>;
  actions: (q: string) => Promise<Action[]>;
  goTo: (p: Panel) => void;
  closePanel: (p: Panel) => void;
  currentLayout: () => string;
  search: () => void;
}

const KEY = "kern.sidebar";

/**
 * Barra lateral: crear y buscar arriba, lo abierto en medio y ajustes abajo. Reutiliza las acciones de la paleta: no duplica lógica.
 * En pantallas anchas es fija y empuja el lienzo; en estrechas es un cajón que se cierra al elegir.
 */
export function initSidebar(d: Deps) {
  const scroll = document.getElementById("sb-scroll")!, foot = document.getElementById("sb-foot")!;
  const body = document.body, narrow = matchMedia("(max-width: 900px)");
  const isOpen = () => body.classList.contains("sb-open");
  const set = (on: boolean, save = true) => {
    if (on === isOpen()) return;
    const before = d.canvas.left();
    body.classList.toggle("sb-open", on);
    if (save && !narrow.matches) localStorage.setItem(KEY, on ? "1" : "0");
    const dx = d.canvas.left() - before; // el lienzo se aparta: la barra no tapa los paneles
    if (dx) { d.canvas.x += dx; d.canvas.apply(false); }
    if (on) void render();
  };
  const open = () => set(true), close = () => set(false), toggle = () => set(!isOpen());
  const picked = () => { if (narrow.matches) close(); };

  document.getElementById("menu-btn")!.addEventListener("click", () => { toggle(); document.getElementById("sb-close")!.focus(); });
  document.getElementById("sb-close")!.addEventListener("click", () => { close(); document.getElementById("menu-btn")!.focus(); });
  document.getElementById("sb-veil")!.addEventListener("click", close);
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); e.stopPropagation(); toggle(); }
    else if (e.key === "Escape" && narrow.matches && isOpen()) close(); // fija no se cierra con Esc: esa tecla es de la terminal
  }, true);
  narrow.addEventListener("change", () => set(!narrow.matches && localStorage.getItem(KEY) !== "0", false));

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const ico = (name: string) => { const s = el("span", "ico"); s.innerHTML = icon(name, 17); return s; };
  const item = (name: string, label: string, onClick: () => void, extra?: HTMLElement, active = false) => {
    const b = el("div", "sb-item" + (active ? " active" : ""));
    b.setAttribute("role", "button"); b.tabIndex = 0;
    if (active) b.setAttribute("aria-current", "true");
    b.append(ico(name), el("span", "lbl", label));
    if (extra) b.append(extra);
    b.addEventListener("click", onClick);
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } });
    return b;
  };
  /** Grupo que se despliega y recuerda si estaba abierto */
  const fold = (id: string, name: string, label: string) => {
    const f = el("details", "sb-fold"), s = el("summary", "sb-item");
    f.open = localStorage.getItem("kern.sb." + id) === "1";
    s.append(ico(name), el("span", "lbl", label), ico("chevRight"));
    f.addEventListener("toggle", () => localStorage.setItem("kern.sb." + id, f.open ? "1" : "0"));
    const box = el("div", "sb-foldbox"); f.append(s, box);
    return { f, box };
  };

  const top = el("div", "sb-top"), tools = fold("tools", "grid", "Más herramientas"), opened = el("div"), layouts = el("div");
  const settings = fold("settings", "settings", "Ajustes"), quick = el("div");
  scroll.append(top, tools.f, opened, layouts);
  foot.append(quick, settings.f);

  /** Solo la lista de lo abierto: se repite a menudo (al cambiar de panel o de título) */
  function renderOpen() {
    if (!isOpen()) return;
    const focusedId = document.querySelector<HTMLElement>(".panel.focused")?.dataset.id;
    opened.replaceChildren(el("div", "sb-title", "Abierto ahora"));
    if (!d.panels.size) opened.append(el("div", "sb-empty", "Lo que abras aparecerá aquí."));
    for (const p of d.panels.values()) {
      const x = el("span", "x"); x.innerHTML = icon("close", 14); x.title = "Cerrar panel";
      x.addEventListener("click", (e) => { e.stopPropagation(); d.closePanel(p); renderOpen(); });
      const row = item(PANEL_ICON[p.state.type] ?? "file", p.state.title, () => { picked(); d.goTo(p); }, x, p.state.id === focusedId);
      const st = p.state.type === "agent" ? AGENT_STATE[p.content?.el.dataset.status as AgentStatus] : undefined;
      if (st) {
        const line = el("small", "sb-state " + st.dot); line.append(el("span", "dot " + st.dot), st.text);
        row.querySelector(".lbl")!.append(line);
      }
      opened.append(row);
    }
  }

  let seq = 0;
  async function render() {
    renderOpen();
    const n = ++seq, acts = await d.actions("");
    if (n !== seq) return;
    const byLabel = (re: RegExp) => acts.filter((a) => re.test(a.label));
    const run = (a: Action) => async () => { picked(); await a.run(); if (isOpen()) void render(); };

    top.replaceChildren();
    for (const [name, label, re, hint] of [["terminal", "Nueva terminal", /^Nueva terminal$/, ""], ["agent", "Lanzar agente", /^Lanzar agente…$/, ""], ["mic", "Hablar con un agente", /^Hablar con un agente$/, ""]] as [string, string, RegExp, string][]) {
      const a = acts.find((x) => re.test(x.label));
      if (a) top.append(item(name, label, run(a), hint ? el("kbd", "", hint) : undefined));
    }
    top.append(item("search", "Buscar", () => { picked(); d.search(); }, el("kbd", "", "Ctrl K")));

    const create: [string, [string, string, RegExp][]][] = [
      ["Código", [["terminal", "Terminal", /^Nueva terminal$/], ["agent", "Agente", /^Lanzar agente…$/], ["editor", "Editor", /^Nuevo editor$/], ["files", "Archivos", /^Nuevo árbol de archivos$/], ["search", "Buscar", /^Nuevo buscar y reemplazar/], ["compare", "Comparar", /^Nuevo comparador/], ["bug", "Depurador", /^Nuevo depurador/]]],
      ["Git y revisión", [["git", "Git", /^Nuevo panel de git$/], ["github", "GitHub", /^Nuevo panel de GitHub/], ["gitlab", "GitLab", /^Nuevo panel de GitLab/]]],
      ["Calidad", [["check", "Tests", /^Nuevo panel de tests$/], ["warn", "Problemas", /^Nuevo panel de problemas/], ["status", "Estado", /^Nuevo estado del proyecto$/], ["shield", "Dependencias", /^Nuevo panel de auditoría/]]],
      ["Servicios y datos", [["browser", "Navegador", /^Nuevo navegador$/], ["http", "HTTP", /^Nuevo cliente HTTP$/], ["sql", "SQL", /^Nuevo cliente SQL/], ["docker", "Docker", /^Nuevo panel de Docker$/], ["logs", "Logs", /^Nuevo panel de logs/], ["env", "Variables", /^Nuevo editor de variables/]]],
      ["Organización", [["notes", "Nota", /^Nueva nota$/], ["checkSquare", "Tareas", /^Nuevo panel de tareas/], ["checkSquare", "TODO", /^Nuevo panel de TODO/], ["clock", "Pomodoro", /^Nuevo pomodoro/], ["history", "Historial", /^Historial de terminales/], ["zone", "Zona", /^Nueva zona$/]]],
    ];
    tools.box.replaceChildren();
    for (const [group, list] of create) {
      const grid = el("div", "sb-grid");
      for (const [name, label, re] of list) {
        const a = acts.find((x) => re.test(x.label));
        if (!a) continue;
        const b = el("button"); b.append(ico(name), document.createTextNode(label));
        b.addEventListener("click", run(a));
        grid.append(b);
      }
      if (grid.children.length) tools.box.append(el("div", "sb-title", group), grid);
    }

    layouts.replaceChildren(el("div", "sb-title", "Espacios de trabajo"));
    const saved = byLabel(/^Cargar layout: /);
    for (const a of saved) {
      const name = a.label.replace("Cargar layout: ", "");
      layouts.append(item("layout", name, run(a), undefined, name === d.currentLayout()));
    }
    for (const a of byLabel(/^Snapshot: /)) layouts.append(item("snapshot", a.label.replace("Snapshot: ", "Snapshot · "), run(a)));
    for (const a of byLabel(/^(Guardar layout como…|Guardar snapshot del layout…)$/)) layouts.append(item("plus", a.label.replace("…", ""), run(a)));

    quick.replaceChildren();
    const phone = acts.find((a) => /^Conectar mi celular/.test(a.label));
    if (phone) quick.append(item("phone", "Conectar mi celular", run(phone)));

    settings.box.replaceChildren();
    const list: [string, RegExp][] = [
      ["key", /^Conectar cuentas/], ["terminal", /^Configurar atajos/], ["hook", /^Editar hooks/], ["plugin", /^Plugins instalados/], ["shield", /^Ver registro de auditoría/],
      ["memory", /^Memoria compartida/], ["bell", /^Configurar webhook de Slack/], ["bell", /^Configurar webhook de Discord/],
    ];
    for (const [ico, re] of list) { const a = acts.find((x) => re.test(x.label)); if (a) settings.box.append(item(ico, a.label.replace("…", ""), run(a))); }
    settings.box.append(item("layout", `Fondo: ${(BACKDROPS.find((b) => b.id === getBackdrop()) ?? BACKDROPS[0]).label} (cambiar)`, () => { const all = BACKDROPS.filter((b) => b.id !== "imagen" || imageAvailable()); const i = all.findIndex((b) => b.id === getBackdrop()); setBackdrop(all[(i + 1) % all.length].id); render(); }));
    settings.box.append(item("eye", getContrast() ? "Quitar el alto contraste" : "Activar alto contraste", () => { setContrast(!getContrast()); }));
  }

  onTheme(() => { if (isOpen()) void render(); });
  window.addEventListener("kern:panel", renderOpen);
  if (!narrow.matches && localStorage.getItem(KEY) !== "0") set(true, false);
  return { open, close, toggle, render: () => { if (isOpen()) void render(); } };
}
