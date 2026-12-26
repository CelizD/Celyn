import type { Action } from "./palette";
import type { Canvas } from "./canvas";
import type { Panel } from "./panel";
import type { Minimap } from "./minimap";
import { icon } from "./icons";
import { getTheme, onTheme, toggleTheme } from "./theme";

interface Deps { canvas: Canvas; panels: Map<string, Panel>; minimap: Minimap; actions: (q: string) => Promise<Action[]> }

/** Lo que más se usa, siempre a la vista; el resto está en el menú y la paleta */
const TOOLS: [string, string, RegExp][] = [
  ["terminal", "Nueva terminal", /^Nueva terminal$/],
  ["agent", "Lanzar un agente", /^Lanzar agente…$/],
  ["editor", "Nuevo editor", /^Nuevo editor$/],
  ["files", "Archivos del proyecto", /^Nuevo árbol de archivos$/],
  ["git", "Panel de git", /^Nuevo panel de git$/],
  ["search", "Buscar en el proyecto", /^Nuevo buscar y reemplazar/],
  ["browser", "Nuevo navegador", /^Nuevo navegador$/],
  ["notes", "Nueva nota", /^Nueva nota$/],
];

/** Ejecuta una acción de la paleta por su nombre: la barra no duplica lógica */
export const runAction = async (actions: Deps["actions"], re: RegExp) => { await (await actions("")).find((a) => re.test(a.label))?.run(); };

export function initDock({ canvas, panels, minimap, actions }: Deps) {
  const button = (ico: string, label: string, run: () => unknown) => {
    const b = document.createElement("button");
    b.type = "button"; b.innerHTML = icon(ico, 19); b.dataset.tip = label; b.setAttribute("aria-label", label);
    b.addEventListener("click", () => { void run(); });
    return b;
  };
  const tools = document.getElementById("dock-tools")!, foot = document.getElementById("dock-foot")!;
  for (const [ico, label, re] of TOOLS) tools.append(button(ico, label, () => runAction(actions, re)));
  const theme = button("moon", "", toggleTheme);
  const syncTheme = () => { const dark = getTheme() === "dark", t = dark ? "Usar tema claro" : "Usar tema oscuro"; theme.innerHTML = icon(dark ? "sun" : "moon", 19); theme.dataset.tip = t; theme.setAttribute("aria-label", t); };
  syncTheme(); onTheme(syncTheme);
  foot.append(button("phone", "Conectar mi celular", () => runAction(actions, /^Conectar mi celular/)), theme);

  const c = () => canvas.center();
  const on = (id: string, ico: string, run: () => void) => { const b = document.getElementById(id)!; b.innerHTML = icon(ico, 16); b.addEventListener("click", run); };
  on("zoom-out", "minus", () => canvas.zoomAt(c().x, c().y, canvas.zoom / 1.2));
  on("zoom-in", "plus", () => canvas.zoomAt(c().x, c().y, canvas.zoom * 1.2));
  on("zoom-fit", "fit", () => canvas.fit([...panels.values()].map((p) => p.state)));
  on("zoom-map", "map", () => minimap.toggle());
  document.getElementById("zoomlabel")!.addEventListener("click", () => canvas.zoomAt(c().x, c().y, 1));
}
