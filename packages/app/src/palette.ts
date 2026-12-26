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
    this.items = items; this.sel = 0; this.render();
  }
  render() {
    this.list.innerHTML = "";
    this.items.slice(0, 50).forEach((a, i) => {
      const li = document.createElement("li");
      li.textContent = a.label + (a.hint ? "  — " + a.hint : "");
      li.id = "pal-" + i; li.setAttribute("role", "option"); li.tabIndex = -1; li.setAttribute("aria-selected", String(i === this.sel));
      if (i === this.sel) { li.className = "sel"; this.input.setAttribute("aria-activedescendant", li.id); }
      li.onclick = () => this.run(a);
      this.list.append(li);
    });
  }
  async run(a?: Action) { if (!a) return; this.close(); this.onRun(a); await a.run(); }
}

export function fuzzy(q: string, s: string) {
  q = q.toLowerCase(); s = s.toLowerCase();
  let i = 0;
  for (const c of s) if (c === q[i]) i++;
  return i === q.length;
}
