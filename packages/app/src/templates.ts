// Plantillas de espacio de trabajo: paneles ya colocados; {cwd} se sustituye por la carpeta del proyecto
import type { PanelState } from "./state";

export interface Template { name: string; desc: string; panels: Omit<PanelState, "id">[] }
const P = (type: string, x: number, y: number, w: number, h: number, title: string, props: Record<string, any> = {}) => ({ type, x, y, w, h, title, props });

export const BUILTIN: Template[] = [
  { name: "Proyecto web", desc: "servidor de desarrollo, shell, git, estado y archivos", panels: [
    P("terminal", 0, 0, 640, 360, "dev", { cwd: "{cwd}", run: "npm run dev" }),
    P("terminal", 0, 390, 640, 320, "shell", { cwd: "{cwd}" }),
    P("files", 670, 0, 300, 360, "archivos", { root: "{cwd}" }),
    P("git", 670, 390, 420, 320, "git", { cwd: "{cwd}" }),
    P("status", 1000, 0, 420, 360, "estado", { cwd: "{cwd}" }),
  ] },
  { name: "Revisión de código", desc: "git, estado, terminal y notas para apuntar", panels: [
    P("git", 0, 0, 560, 440, "git", { cwd: "{cwd}" }),
    P("terminal", 590, 0, 600, 440, "terminal", { cwd: "{cwd}" }),
    P("status", 0, 470, 560, 360, "estado", { cwd: "{cwd}" }),
    P("notes", 590, 470, 420, 360, "notas", { text: "# Revisión\n\n- [ ] \n" }),
  ] },
  { name: "Backend y base de datos", desc: "terminal, cliente SQL, HTTP y Docker", panels: [
    P("terminal", 0, 0, 620, 400, "api", { cwd: "{cwd}" }),
    P("http", 650, 0, 480, 400, "http"),
    P("sql", 0, 430, 620, 360, "sql"),
    P("docker", 650, 430, 560, 360, "docker"),
  ] },
];

/** Sustituye {cwd} en las props y crea ids nuevos */
export function instantiate(t: Template, cwd: string, uid: () => string): PanelState[] {
  const sub = (v: any): any => typeof v === "string" ? v.split("{cwd}").join(cwd) : Array.isArray(v) ? v.map(sub) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)])) : v;
  return t.panels.map((p) => ({ ...p, id: uid(), props: sub(p.props) }));
}

/** Convierte un layout en plantilla: las rutas de proyecto pasan a {cwd}; se quitan agentes y datos sensibles */
export function toTemplate(name: string, panels: PanelState[]): Template {
  const keep = panels.filter((p) => p.type !== "agent" && p.type !== "accounts");
  const dirs = new Set(keep.map((p) => p.props.cwd ?? p.props.root).filter((d) => typeof d === "string" && d && d !== "~"));
  const common = dirs.size === 1 ? [...dirs][0] : "";
  return { name, desc: "plantilla propia", panels: keep.map(({ id, ...p }) => {
    const props = { ...p.props };
    delete props.tabs; delete props.active; delete props.sel;
    if (typeof props.db === "string" && /^[a-z]+:\/\//i.test(props.db)) props.db = "";
    if (common) for (const k of ["cwd", "root"]) if (props[k] === common) props[k] = "{cwd}";
    return { ...p, props };
  }) };
}
