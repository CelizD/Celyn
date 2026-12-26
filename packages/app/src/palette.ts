import { icon } from "./icons";

export interface Action { label: string; hint?: string; run(): unknown; }

export class Palette {
  el = document.getElementById("palette")!;
  input = document.getElementById("palette-input") as HTMLInputElement;
  list = document.getElementById("palette-list")!;
  items: Action[] = [];
  sel = 0;
  constructor(private source: (q: string) => Action[] | Promise<Action[]>, private onRun: (a: Action) => void = () => {}) {
    this.input.addEventListener("input", () => this.refresh());
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.close();
      else if (e.key === "ArrowDown") { this.sel = Math.min(this.items.length - 1, this.sel + 1); this.render(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { this.sel = Math.max(0, this.sel - 1); this.render(); e.preventDefault(); }
      else if (e.key === "Enter") { e.preventDefault(); void this.accept(); }
    });
    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); e.stopPropagation(); this.el.hidden ? this.open() : this.close(); }
    }, true); // captura: xterm/Monaco no deben tragarse el atajo
  }
  open(q = "") { this.el.hidden = false; this.input.value = q; this.input.focus(); this.refresh(); }
  close() { this.el.hidden = true; }
  private seq = 0;
  private loading: Promise<void> | null = null;
  /** Enter: si la lista aún se está calculando, espera a la de lo que está escrito (no ejecuta un resultado viejo) */
  private async accept() {
    while (this.loading) await this.loading;
    if (!this.el.hidden) await this.run(this.items[this.sel]);
  }
  refresh() {
    const p = this.fill().finally(() => { if (this.loading === p) this.loading = null; });
    return (this.loading = p);
  }
  private async fill() {
    const n = ++this.seq;
    const items = await this.source(this.input.value);
    if (n !== this.seq) return; // llegó otra tecla mientras tanto: este resultado ya está viejo
    // sin nada escrito, lo más usado va primero
    const rank = (a: Action) => { const i = FIRST.findIndex((re) => re.test(a.label)); return i < 0 ? FIRST.length : i; };
    this.items = this.input.value.trim() ? items : [...items].sort((a, b) => rank(a) - rank(b)); this.sel = 0; this.render();
  }
  render() {
    this.list.innerHTML = "";
    this.items.slice(0, 50).forEach((a, i) => {
      const li = document.createElement("li");
      const ico = document.createElement("span"), label = document.createElement("span");
      ico.className = "pal-ico"; ico.innerHTML = icon(iconFor(a.label), 16);
      label.className = "pal-lbl"; label.textContent = a.label;
      li.append(ico, label);
      if (a.hint) { const h = document.createElement("span"); h.className = "pal-hint"; h.textContent = a.hint; li.append(" ", h); }
      li.id = "pal-" + i; li.setAttribute("role", "option"); li.tabIndex = -1; li.setAttribute("aria-selected", String(i === this.sel));
      if (i === this.sel) { li.className = "sel"; this.input.setAttribute("aria-activedescendant", li.id); }
      li.onclick = () => this.run(a);
      this.list.append(li);
    });
    this.list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  }
  async run(a?: Action) { if (!a) return; this.close(); this.onRun(a); await a.run(); }
}

/** Icono según de qué habla la acción; el orden importa: gana la primera que coincide */
const ICONS: [RegExp, string][] = [
  [/voran|dictar|^hablar con/i, "mic"], [/celular|móvil/i, "phone"], [/agente/i, "agent"], [/ssh|terminal|comando|shell/i, "terminal"], [/github/i, "github"], [/gitlab/i, "gitlab"], [/linear/i, "linear"], [/docker|contenedor/i, "docker"], [/sql/i, "sql"], [/http/i, "http"],
  [/worktree|rama|\bgit\b/i, "git"], [/navegador/i, "browser"], [/compar/i, "compare"], [/buscar/i, "search"], [/nota/i, "notes"], [/tests?\b/i, "check"], [/tarea|todo/i, "checkSquare"], [/logs?\b/i, "logs"], [/variables/i, "env"], [/depurador/i, "bug"], [/problemas/i, "warn"], [/pomodoro/i, "clock"], [/zona/i, "zone"],
  [/snapshot/i, "snapshot"], [/layout|plantilla|ordenar|alinear|zoom|minimapa/i, "layout"], [/tema|contraste/i, "sun"], [/fondo|paleta/i, "eye"], [/cuentas|token|clave|bóveda/i, "key"], [/slack|discord|aviso|notific/i, "bell"], [/plugin/i, "plugin"], [/hook/i, "hook"], [/auditor|segur/i, "shield"], [/historial|replay/i, "history"], [/enlaz/i, "link"], [/copia|export|import/i, "download"], [/editor/i, "editor"], [/archivo/i, "files"],
];
const FIRST = [/^Nueva terminal$/, /^Lanzar agente…$/, /^Nuevo editor$/, /^Nuevo árbol de archivos$/, /^Nuevo panel de git$/, /^Nuevo buscar y reemplazar/, /^Nuevo navegador$/, /^Nueva nota$/, /^Conectar mi celular/, /^Conectar cuentas/, /^Cambiar tema/];
const iconFor = (label: string) => ICONS.find(([re]) => re.test(label))?.[1] ?? "chevRight";

export function fuzzy(q: string, s: string) {
  q = q.toLowerCase(); s = s.toLowerCase();
  let i = 0;
  for (const c of s) if (c === q[i]) i++;
  return i === q.length;
}
