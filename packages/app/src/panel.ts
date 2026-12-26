import { askText } from "./dialogs";
import type { Canvas } from "./canvas";
import type { PanelState } from "./state";
import { icon, PANEL_ICON } from "./icons";

export interface PanelContent {
  el: HTMLElement;
  onResize?(): void;
  focus?(): void;
  /** permanent=true: el panel se cierra de verdad (se mata la sesión); false: solo se desconecta (cambio de layout) */
  dispose?(permanent?: boolean): void;
  /** called when a collaborator changes this panel's props */
  update?(props: Record<string, any>): void;
  /** text used by unified search */
  searchText?(): string;
  /** líneas de la terminal tal como se ven, con las partidas ya unidas */
  rows?(): string[];
  /** inserta texto donde está el cursor (portapapeles y fragmentos) */
  insertText?(text: string): void;
}

export class Panel {
  el = document.createElement("div");
  titleEl = document.createElement("span");
  body = document.createElement("div");
  content!: PanelContent;
  static z = 1;

  constructor(public state: PanelState, private canvas: Canvas, private cb: { onChange(): void; onClose(p: Panel): void; onFocus(p: Panel): void; onDragStart?(p: Panel): void; onMove?(p: Panel, dx: number, dy: number): void; onCollapse?(p: Panel): void }) {
    this.el.className = "panel";
    this.el.dataset.id = state.id;
    this.el.setAttribute("role", "group");
    this.el.setAttribute("aria-label", `${state.type}: ${state.title}`);
    const bar = document.createElement("div");
    bar.className = "panel-title";
    this.titleEl.className = "name";
    this.titleEl.textContent = state.title;
    const close = document.createElement("button");
    close.innerHTML = icon("close", 14); close.title = "Cerrar panel"; close.setAttribute("aria-label", "Cerrar panel " + state.title);
    close.onclick = () => cb.onClose(this);
    const ico = document.createElement("span");
    ico.className = "p-ico"; ico.innerHTML = icon(PANEL_ICON[state.type] ?? "file", 15);
    bar.append(ico);
    if (state.type === "zone") {
      this.el.classList.add("zone");
      const col = document.createElement("button");
      col.className = "collapse";
      col.innerHTML = icon("chevDown", 14); col.setAttribute("aria-label", "Plegar zona");
      col.onclick = () => { state.props.collapsed = !state.props.collapsed; this.applyCollapsed(); cb.onCollapse?.(this); cb.onChange(); };
      bar.append(this.titleEl, col, close);
      this.titleEl.ondblclick = async () => { const n = await askText("Nombre de la zona", state.title); if (n) { this.setTitle(n); cb.onChange(); } };
      this.applyCollapsed();
    } else bar.append(this.titleEl, close);
    this.body.className = "panel-body";
    const rz = document.createElement("div");
    rz.className = "resize";
    this.el.append(bar, this.body, rz);
    this.layout();

    this.el.addEventListener("pointerdown", () => this.focus(), true);
    bar.addEventListener("pointerdown", () => cb.onDragStart?.(this));
    this.drag(bar, (dx, dy) => { state.x += dx; state.y += dy; this.layout(); cb.onMove?.(this, dx, dy); });
    this.drag(rz, (dx, dy) => { state.w = Math.max(240, state.w + dx); state.h = Math.max(120, state.h + dy); this.layout(); this.content?.onResize?.(); });
  }

  private drag(handle: HTMLElement, fn: (dx: number, dy: number) => void) {
    handle.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      e.preventDefault(); e.stopPropagation();
      this.focus();
      document.body.classList.add("dragging");
      handle.setPointerCapture(e.pointerId);
      let lx = e.clientX, ly = e.clientY;
      const move = (m: PointerEvent) => { fn((m.clientX - lx) / this.canvas.zoom, (m.clientY - ly) / this.canvas.zoom); lx = m.clientX; ly = m.clientY; };
      const up = () => { document.body.classList.remove("dragging"); handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); handle.removeEventListener("pointercancel", up); this.cb.onChange(); };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up); // el sistema puede cortar el gesto (táctil): sin esto seguiría arrastrando
    });
  }

  layout() {
    const s = this.state;
    Object.assign(this.el.style, { left: s.x + "px", top: s.y + "px", width: s.w + "px", height: s.h + "px" });
  }

  applyCollapsed() {
    this.el.classList.toggle("collapsed", !!this.state.props.collapsed);
    const b = this.el.querySelector(".collapse");
    if (b) b.innerHTML = icon(this.state.props.collapsed ? "chevRight" : "chevDown", 14);
  }

  setTitle(t: string) { this.state.title = t; this.titleEl.textContent = t; window.dispatchEvent(new Event("kern:panel")); this.el.setAttribute("aria-label", `${this.state.type}: ${t}`); }

  focus() {
    const was = this.el.classList.contains("focused");
    document.querySelectorAll(".panel.focused").forEach((p) => p.classList.remove("focused"));
    this.el.classList.add("focused");
    if (!was) window.dispatchEvent(new Event("kern:panel"));
    if (this.state.type !== "zone") this.el.style.zIndex = String(++Panel.z);
    this.cb.onFocus(this);
  }

  mount(c: PanelContent) { this.content = c; this.body.append(c.el); }
}
