import type { Action } from "./palette";
import type { Panel } from "./panel";
import { BACKDROPS, getBackdrop, setBackdrop, imageAvailable } from "./backdrop";
import { getTheme, toggleTheme, onTheme, getContrast, setContrast } from "./theme";
import { icon } from "./icons";

/** Tipo de panel -> nombre de icono (ver icons.ts) */
const ICON: Record<string, string> = {
  terminal: "terminal", notes: "notes", editor: "editor", git: "git", github: "github", gitlab: "gitlab", linear: "linear", http: "http", sql: "sql", docker: "docker",
  browser: "browser", files: "files", status: "status", problems: "warn", debug: "bug", tests: "check", todos: "checkSquare", audit: "shield", history: "history", search: "search", logs: "logs", env: "env", tasks: "checkSquare", pomodoro: "history", compare: "git", agent: "agent", zone: "zone", accounts: "accounts",
};

interface Deps {
  panels: Map<string, Panel>;
  actions: (q: string) => Promise<Action[]>;
  goTo: (p: Panel) => void;
  closePanel: (p: Panel) => void;
  currentLayout: () => string;
}

/** Barra lateral (menú). Reutiliza las acciones de la paleta: no duplica lógica. */
export function initSidebar(d: Deps) {
  const scroll = document.getElementById("sb-scroll")!;
  const body = document.body;
  const open = () => { body.classList.add("sb-open"); render(); };
  const close = () => body.classList.remove("sb-open");
  const toggle = () => (body.classList.contains("sb-open") ? close() : open());

  document.getElementById("menu-btn")!.addEventListener("click", toggle);
  document.getElementById("sb-close")!.addEventListener("click", close);
  document.getElementById("sb-veil")!.addEventListener("click", close);
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); e.stopPropagation(); toggle(); }
    else if (e.key === "Escape" && body.classList.contains("sb-open")) close();
  }, true);
  onTheme(() => { if (body.classList.contains("sb-open")) render(); });

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const item = (ico: string, label: string, onClick: () => void, extra?: HTMLElement, active = false) => {
    const b = el("div", "sb-item" + (active ? " active" : ""));
    b.setAttribute("role", "button"); b.tabIndex = 0;
    const ic = el("span", "ico"); ic.innerHTML = icon(ico, 17);
    b.append(ic, el("span", "lbl", label));
    if (extra) b.append(extra);
    b.addEventListener("click", onClick);
    b.addEventListener("keydown", (e) => { if (e.key === "Enter") onClick(); });
    return b;
  };

  async function render() {
    const acts = await d.actions("");
    const byLabel = (re: RegExp) => acts.filter((a) => re.test(a.label));
    const run = (a: Action) => () => { close(); a.run(); };
    scroll.replaceChildren();

    // --- Crear ---
    scroll.append(el("div", "sb-title", "Crear"));
    const grid = el("div", "sb-grid");
    const create: [string, string, RegExp][] = [
      ["terminal", "Terminal", /^Nueva terminal$/], ["notes", "Nota", /^Nueva nota$/], ["editor", "Editor", /^Nuevo editor$/], ["git", "Git", /^Nuevo panel de git$/],
      ["browser", "Navegador", /^Nuevo navegador$/], ["http", "HTTP", /^Nuevo cliente HTTP$/], ["sql", "SQL", /^Nuevo cliente SQL/], ["docker", "Docker", /^Nuevo panel de Docker$/],
      ["github", "GitHub", /^Nuevo panel de GitHub/], ["gitlab", "GitLab", /^Nuevo panel de GitLab/], ["zone", "Zona", /^Nueva zona$/], ["agent", "Agente", /^Lanzar agente…$/],
      ["files", "Archivos", /^Nuevo árbol de archivos$/], ["status", "Estado", /^Nuevo estado del proyecto$/], ["bug", "Depurador", /^Nuevo depurador/], ["warn", "Problemas", /^Nuevo panel de problemas/], ["check", "Tests", /^Nuevo panel de tests$/], ["checkSquare", "TODO", /^Nuevo panel de TODO/], ["shield", "Dependencias", /^Nuevo panel de auditoría/], ["history", "Historial", /^Historial de terminales/], ["search", "Buscar", /^Nuevo buscar y reemplazar/], ["logs", "Logs", /^Nuevo panel de logs/], ["env", "Variables", /^Nuevo editor de variables/], ["checkSquare", "Tareas", /^Nuevo panel de tareas/], ["history", "Pomodoro", /^Nuevo pomodoro/], ["git", "Comparar", /^Nuevo comparador/],
    ];
    for (const [ico, name, re] of create) {
      const a = acts.find((x) => re.test(x.label));
      if (!a) continue;
      const b = el("button"); const ic = el("span", "ico"); ic.innerHTML = icon(ico, 17); b.append(ic, document.createTextNode(name));
      b.addEventListener("click", run(a));
      grid.append(b);
    }
    scroll.append(grid);

    // --- Paneles abiertos ---
    scroll.append(el("div", "sb-title", `Paneles abiertos (${d.panels.size})`));
    if (!d.panels.size) scroll.append(el("div", "sb-empty", "Ninguno todavía"));
    const focusedId = document.querySelector<HTMLElement>(".panel.focused")?.dataset.id;
    for (const p of d.panels.values()) {
      const x = el("span", "x", "×"); x.title = "Cerrar panel";
      x.addEventListener("click", (e) => { e.stopPropagation(); d.closePanel(p); render(); });
      scroll.append(item(ICON[p.state.type] ?? "file", p.state.title, () => { close(); d.goTo(p); }, x, p.state.id === focusedId));
    }

    // --- Layouts y snapshots ---
    scroll.append(el("div", "sb-title", "Layouts"));
    const layouts = byLabel(/^Cargar layout: /);
    for (const a of layouts) {
      const name = a.label.replace("Cargar layout: ", "");
      scroll.append(item("layout", name, run(a), undefined, name === d.currentLayout()));
    }
    if (!layouts.length) scroll.append(el("div", "sb-empty", "Aún no has guardado layouts"));
    for (const a of byLabel(/^Snapshot: /)) scroll.append(item("snapshot", a.label.replace("Snapshot: ", "Snapshot · "), run(a)));
    for (const a of byLabel(/^(Guardar layout como…|Guardar snapshot del layout…)$/)) scroll.append(item("plus", a.label.replace("…", ""), run(a)));

    // --- Cuentas y ajustes ---
    scroll.append(el("div", "sb-title", "Cuentas y ajustes"));
    const settings: [string, RegExp][] = [
      ["key", /^Conectar cuentas/], ["terminal", /^Configurar atajos/], ["hook", /^Editar hooks/], ["plugin", /^Plugins instalados/], ["shield", /^Ver registro de auditoría/],
      ["memory", /^Memoria compartida/], ["bell", /^Configurar webhook de Slack/], ["bell", /^Configurar webhook de Discord/],
    ];
    for (const [ico, re] of settings) { const a = acts.find((x) => re.test(x.label)); if (a) scroll.append(item(ico, a.label.replace("…", ""), run(a))); }
    scroll.append(item("layout", `Fondo: ${(BACKDROPS.find((b) => b.id === getBackdrop()) ?? BACKDROPS[0]).label} (cambiar)`, () => { const all = BACKDROPS.filter((b) => b.id !== "imagen" || imageAvailable()); const i = all.findIndex((b) => b.id === getBackdrop()); setBackdrop(all[(i + 1) % all.length].id); render(); }));
    scroll.append(item("eye", getContrast() ? "Quitar el alto contraste" : "Activar alto contraste", () => { setContrast(!getContrast()); }));
    scroll.append(item(getTheme() === "dark" ? "sun" : "moon", getTheme() === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro", () => { toggleTheme(); }));
  }

  return { open, close, toggle, render };
}
