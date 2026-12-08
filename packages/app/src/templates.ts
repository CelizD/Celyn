// Plantillas de espacio de trabajo: paneles ya colocados; {cwd} se sustituye por la carpeta del proyecto
import type { PanelState } from "./state";

export interface Template { name: string; desc: string; panels: Omit<PanelState, "id">[] }
const P = (type: string, x: number, y: number, w: number, h: number, title: string, props: Record<string, any> = {}) => ({ type, x, y, w, h, title, props });

export const BUILTIN: Template[] = [
  { name: "Proyecto web", desc: "servidor de desarrollo, shell, git, estado y archivos", panels: [
    P("terminal", 0, 0, 640, 360, "dev", { cwd: "{cwd}", run: "{devcmd=npm run dev}" }),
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
  { name: "Día de trabajo", desc: "tareas, pomodoro, git, terminal y notas del día", panels: [
    P("tasks", 0, 0, 440, 380, "tareas", { dir: "{cwd}" }),
    P("pomodoro", 470, 0, 380, 380, "pomodoro", { dir: "{cwd}" }),
    P("git", 0, 410, 560, 380, "git", { cwd: "{cwd}" }),
    P("terminal", 590, 410, 600, 380, "terminal", { cwd: "{cwd}" }),
    P("notes", 880, 0, 380, 380, "notas del día", { text: "# Hoy\n\n- [ ] \n" }),
  ] },
  { name: "Frontend", desc: "servidor, navegador, problemas y tests", panels: [
    P("terminal", 0, 0, 600, 340, "dev", { cwd: "{cwd}", run: "{devcmd=npm run dev}" }),
    P("browser", 630, 0, 640, 480, "vista", { url: "{url=http://localhost:5173}" }),
    P("problems", 0, 370, 600, 330, "problemas", { cwd: "{cwd}", live: true }),
    P("tests", 630, 510, 640, 320, "tests", { cwd: "{cwd}" }),
    P("files", 1300, 0, 300, 480, "archivos", { root: "{cwd}" }),
  ] },
  { name: "Depurar", desc: "depurador, editor, terminal y problemas", panels: [
    P("debug", 0, 0, 780, 460, "depurador", { cwd: "{cwd}", script: "{script=index.js}" }),
    P("terminal", 810, 0, 560, 460, "terminal", { cwd: "{cwd}" }),
    P("problems", 0, 490, 780, 320, "problemas", { cwd: "{cwd}", live: true }),
    P("todos", 810, 490, 560, 320, "TODO", { cwd: "{cwd}" }),
  ] },
  { name: "Servicio con contenedores", desc: "terminal, Docker, logs, variables y HTTP", panels: [
    P("terminal", 0, 0, 600, 380, "servicio", { cwd: "{cwd}", run: "{cmd=docker compose up}" }),
    P("docker", 630, 0, 560, 380, "docker"),
    P("logs", 0, 410, 600, 360, "logs", { cwd: "{cwd}" }),
    P("env", 630, 410, 560, 360, ".env", { dir: "{cwd}" }),
    P("http", 1220, 0, 480, 380, "http"),
  ] },
  { name: "Ciencia de datos", desc: "terminal con Python, editor, SQL y notas", panels: [
    P("terminal", 0, 0, 620, 400, "python", { cwd: "{cwd}", run: "{cmd=python3}" }),
    P("files", 650, 0, 300, 400, "archivos", { root: "{cwd}" }),
    P("sql", 0, 430, 620, 360, "sql"),
    P("notes", 650, 430, 420, 360, "hallazgos", { text: "# Hallazgos\n\n- [ ] \n" }),
  ] },
];

const VAR = /\{(\w+)(?:=([^}]*))?\}/g;

/** Variables de la plantilla (todas menos {cwd}) con su valor por defecto: {nombre} o {nombre=valor} */
export function collectVars(t: Template): { name: string; def: string }[] {
  const seen = new Map<string, string>();
  const walk = (v: any) => {
    if (typeof v === "string") for (const m of v.matchAll(VAR)) { if (m[1] !== "cwd" && (!seen.has(m[1]) || (m[2] && !seen.get(m[1]))) ) seen.set(m[1], m[2] ?? ""); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  t.panels.forEach((p) => { walk(p.props); walk(p.title); });
  return [...seen].map(([name, def]) => ({ name, def }));
}

/** Sustituye {cwd} y las variables, y crea ids nuevos */
export function instantiate(t: Template, cwd: string, uid: () => string, vars: Record<string, string> = {}): PanelState[] {
  const fill = (s: string) => s.split("{cwd}").join(cwd).replace(VAR, (m, n, d) => (n in vars ? vars[n] : d ?? m));
  const sub = (v: any): any => typeof v === "string" ? fill(v) : Array.isArray(v) ? v.map(sub) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)])) : v;
  return t.panels.map((p) => ({ ...p, title: fill(p.title), id: uid(), props: sub(p.props) }));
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
