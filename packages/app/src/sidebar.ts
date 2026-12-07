import type { Action } from "./palette";
import type { Panel } from "./panel";
import { getTheme, toggleTheme, onTheme } from "./theme";

const ICON: Record<string, string> = {
  terminal: "⌨️", notes: "📝", editor: "📄", git: "🌿", github: "🐙", gitlab: "🦊", linear: "📐", http: "🌐", sql: "🗄️", docker: "🐳",
  browser: "🧭", files: "🗂️", status: "🚦", history: "🕘", search: "🔎", logs: "📜", env: "🔐", agent: "🤖", zone: "▭", accounts: "🔑", clock: "🕐",
};

interface Deps {
  panels: Map<string, Panel>;
  actions: (q: string) => Promise<Action[]>;
  goTo: (p: Panel) => void;
  closePanel: (p: Panel) => void;
  currentLayout: () => string;
}

/** Barra lateral (☰). Reutiliza las acciones de la paleta: no duplica lógica. */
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
    b.append(el("span", "ico", ico), el("span", "lbl", label));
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
      ["⌨️", "Terminal", /^Nueva terminal$/], ["📝", "Nota", /^Nueva nota$/], ["📄", "Editor", /^Nuevo editor$/], ["🌿", "Git", /^Nuevo panel de git$/],
      ["🧭", "Navegador", /^Nuevo navegador$/], ["🌐", "HTTP", /^Nuevo cliente HTTP$/], ["🗄️", "SQL", /^Nuevo cliente SQL/], ["🐳", "Docker", /^Nuevo panel de Docker$/],
      ["🐙", "GitHub", /^Nuevo panel de GitHub/], ["🦊", "GitLab", /^Nuevo panel de GitLab/], ["▭", "Zona", /^Nueva zona$/], ["🤖", "Agente", /^Lanzar agente…$/],
      ["🗂️", "Archivos", /^Nuevo árbol de archivos$/], ["🚦", "Estado", /^Nuevo estado del proyecto$/], ["🕘", "Historial", /^Historial de terminales/], ["🔎", "Buscar", /^Nuevo buscar y reemplazar/], ["📜", "Logs", /^Nuevo panel de logs/], ["🔐", "Variables", /^Nuevo editor de variables/],
    ];
    for (const [ico, name, re] of create) {
      const a = acts.find((x) => re.test(x.label));
      if (!a) continue;
      const b = el("button"); b.append(el("span", "ico", ico), document.createTextNode(name));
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
      scroll.append(item(ICON[p.state.type] ?? "▫️", p.state.title, () => { close(); d.goTo(p); }, x, p.state.id === focusedId));
    }

    // --- Layouts y snapshots ---
    scroll.append(el("div", "sb-title", "Layouts"));
    const layouts = byLabel(/^Cargar layout: /);
    for (const a of layouts) {
      const name = a.label.replace("Cargar layout: ", "");
      scroll.append(item("🗂️", name, run(a), undefined, name === d.currentLayout()));
    }
    if (!layouts.length) scroll.append(el("div", "sb-empty", "Aún no has guardado layouts"));
    for (const a of byLabel(/^Snapshot: /)) scroll.append(item("📸", a.label.replace("Snapshot: ", "Snapshot · "), run(a)));
    for (const a of byLabel(/^(Guardar layout como…|Guardar snapshot del layout…)$/)) scroll.append(item("＋", a.label.replace("…", ""), run(a)));

    // --- Cuentas y ajustes ---
    scroll.append(el("div", "sb-title", "Cuentas y ajustes"));
    const settings: [string, RegExp][] = [
      ["🔑", /^Conectar cuentas/], ["⌨️", /^Configurar atajos/], ["🪝", /^Editar hooks/], ["🧩", /^Plugins instalados/], ["🛡️", /^Ver registro de auditoría/],
      ["🧠", /^Memoria compartida/], ["🔔", /^Configurar webhook de Slack/], ["🔔", /^Configurar webhook de Discord/],
    ];
    for (const [ico, re] of settings) { const a = acts.find((x) => re.test(x.label)); if (a) scroll.append(item(ico, a.label.replace("…", ""), run(a))); }
    scroll.append(item(getTheme() === "dark" ? "☀️" : "🌙", getTheme() === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro", () => { toggleTheme(); }));
  }

  return { open, close, toggle, render };
}
