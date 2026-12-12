import type { Canvas } from "./canvas";
import type { Panel } from "./panel";
import { esc, num } from "./html.js";

export class Minimap {
  el = document.createElement("div");
  private sig = "";
  private bounds = { x: 0, y: 0, s: 1 };
  constructor(private canvas: Canvas, private panels: Map<string, Panel>) {
    this.el.id = "minimap";
    document.body.append(this.el);
    this.el.addEventListener("pointerdown", (e) => {
      const r = this.el.getBoundingClientRect();
      const wx = (e.clientX - r.left) / this.bounds.s + this.bounds.x;
      const wy = (e.clientY - r.top) / this.bounds.s + this.bounds.y;
      this.canvas.x = window.innerWidth / 2 - wx * this.canvas.zoom;
      this.canvas.y = window.innerHeight / 2 - wy * this.canvas.zoom;
      this.canvas.apply();
    });
    const loop = () => { this.render(); requestAnimationFrame(loop); };
    loop();
  }
  toggle() { this.el.style.display = this.el.style.display === "none" ? "" : "none"; }
  render() {
    const c = this.canvas, W = 200, H = 140;
    const view = { x: -c.x / c.zoom, y: -c.y / c.zoom, w: window.innerWidth / c.zoom, h: window.innerHeight / c.zoom };
    const rects = [...this.panels.values()].map((p) => ({ ...p.state }));
    const sig = JSON.stringify([view, rects.map((r) => [r.x, r.y, r.w, r.h, r.type])]);
    if (sig === this.sig) return;
    this.sig = sig;
    const all = [...rects, { x: view.x, y: view.y, w: view.w, h: view.h, type: "view" } as any];
    const minX = Math.min(...all.map((r) => r.x)), minY = Math.min(...all.map((r) => r.y));
    const maxX = Math.max(...all.map((r) => r.x + r.w)), maxY = Math.max(...all.map((r) => r.y + r.h));
    const s = Math.min(W / (maxX - minX || 1), H / (maxY - minY || 1));
    this.bounds = { x: minX, y: minY, s };
    const box = (r: any, cls: string) => `<i class="${esc(cls)}" style="left:${num((r.x - minX) * s)}px;top:${num((r.y - minY) * s)}px;width:${num(r.w * s)}px;height:${num(r.h * s)}px"></i>`;
    this.el.innerHTML = rects.map((r) => box(r, "mm-" + r.type)).join("") + box(view, "mm-view");
  }
}
