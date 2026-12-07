// Enlaces visuales entre paneles: una línea que une dos paneles y los sigue al moverlos
import type { Panel } from "./panel";

export type Link = [string, string];
const NS = "http://www.w3.org/2000/svg";

/** Punto donde la recta centro→(tx,ty) sale del rectángulo */
function edge(p: { x: number; y: number; w: number; h: number }, tx: number, ty: number) {
  const cx = p.x + p.w / 2, cy = p.y + p.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min(dx ? p.w / 2 / Math.abs(dx) : Infinity, dy ? p.h / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * s, y: cy + dy * s };
}

export class Links {
  list: Link[] = [];
  private svg = document.createElementNS(NS, "svg");
  private sig = "\0";
  onChange: () => void = () => {};
  /** enlaces dirigidos (a → b): se dibuja una flecha en b */
  directed: (a: string, b: string) => boolean = () => false;

  constructor(world: HTMLElement, private panels: Map<string, Panel>) {
    this.svg.setAttribute("id", "links");
    this.svg.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none;z-index:0";
    world.prepend(this.svg);
    const tick = () => { this.draw(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }

  has(a: string, b: string) { return this.list.some(([x, y]) => (x === a && y === b) || (x === b && y === a)); }
  add(a: string, b: string) { if (a === b || this.has(a, b)) return false; this.list.push([a, b]); this.sig = "\0"; this.onChange(); return true; }
  remove(a: string, b: string) { this.list = this.list.filter(([x, y]) => !((x === a && y === b) || (x === b && y === a))); this.sig = "\0"; this.onChange(); }
  removePanel(id: string) { const n = this.list.length; this.list = this.list.filter(([x, y]) => x !== id && y !== id); if (n !== this.list.length) { this.sig = "\0"; this.onChange(); } }
  set(list: Link[] | undefined) { this.list = (list ?? []).map(([a, b]) => [a, b] as Link); this.sig = "\0"; }
  /** Enlaces de los que forma parte un panel */
  of(id: string) { return this.list.filter(([a, b]) => a === id || b === id); }

  private draw() {
    const parts: string[] = [];
    for (const [a, b] of this.list) {
      const pa = this.panels.get(a)?.state, pb = this.panels.get(b)?.state;
      if (pa && pb) parts.push(`${this.directed(a, b) ? ">" : ""}${a}:${pa.x},${pa.y},${pa.w},${pa.h}|${b}:${pb.x},${pb.y},${pb.w},${pb.h}`);
    }
    const sig = parts.join(";");
    if (sig === this.sig) return;
    this.sig = sig;
    this.svg.replaceChildren();
    for (const [a, b] of this.list) {
      const pa = this.panels.get(a)?.state, pb = this.panels.get(b)?.state;
      if (!pa || !pb) continue;
      const p1 = edge(pa, pb.x + pb.w / 2, pb.y + pb.h / 2), p2 = edge(pb, pa.x + pa.w / 2, pa.y + pa.h / 2);
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2, bend = Math.min(80, Math.hypot(p2.x - p1.x, p2.y - p1.y) / 5);
      const g = document.createElementNS(NS, "g");
      g.dataset.a = a; g.dataset.b = b;
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const cx = mx + ((p1.y - p2.y) / len) * bend, cy = my + ((p2.x - p1.x) / len) * bend;
      const d = `M${p1.x},${p1.y} Q${cx},${cy} ${p2.x},${p2.y}`;
      const line = document.createElementNS(NS, "path");
      line.setAttribute("d", d); line.setAttribute("fill", "none"); line.setAttribute("stroke", "var(--accent)"); line.setAttribute("stroke-width", "2.5"); line.setAttribute("stroke-dasharray", "7 5"); line.setAttribute("stroke-linecap", "round");
      const hit = document.createElementNS(NS, "path"); // zona de clic más ancha
      hit.setAttribute("d", d); hit.setAttribute("fill", "none"); hit.setAttribute("stroke", "transparent"); hit.setAttribute("stroke-width", "16"); hit.style.pointerEvents = "stroke"; hit.style.cursor = "pointer";
      hit.addEventListener("dblclick", (e) => { e.stopPropagation(); this.remove(a, b); });
      const t = document.createElementNS(NS, "title"); t.textContent = "Doble clic para quitar el enlace";
      hit.append(t);
      g.append(line, hit);
      if (this.directed(a, b)) {
        const ang = Math.atan2(p2.y - cy, p2.x - cx), s = 13;
        const tri = document.createElementNS(NS, "polygon");
        tri.setAttribute("points", `${p2.x},${p2.y} ${p2.x - s * Math.cos(ang - 0.45)},${p2.y - s * Math.sin(ang - 0.45)} ${p2.x - s * Math.cos(ang + 0.45)},${p2.y - s * Math.sin(ang + 0.45)}`);
        tri.setAttribute("fill", "var(--accent)");
        g.append(tri);
      }
      for (const p of [p1, p2]) {
        const c = document.createElementNS(NS, "circle");
        c.setAttribute("cx", String(p.x)); c.setAttribute("cy", String(p.y)); c.setAttribute("r", "5"); c.setAttribute("fill", "var(--accent)");
        g.append(c);
      }
      this.svg.append(g);
    }
  }
}
