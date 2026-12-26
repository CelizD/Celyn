export class Canvas {
  x = 0; y = 0; zoom = 1;
  viewport = document.getElementById("viewport")!;
  world = document.getElementById("world")!;
  onChange: () => void = () => {};
  onTransform: () => void = () => {};

  constructor() {
    this.viewport.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const f = Math.exp(-e.deltaY * 0.01);
        this.zoomAt(e.clientX, e.clientY, this.zoom * f);
      } else {
        this.x -= e.deltaX; this.y -= e.deltaY;
        this.apply();
      }
    }, { passive: false });

    // arrastrar el fondo (ratón o un dedo) y pellizcar con dos dedos para hacer zoom
    const pts = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    this.viewport.addEventListener("pointerdown", (e) => {
      if (e.target !== this.viewport && e.target !== this.world && !(e.target as Element).closest?.("#links")) return;
      this.viewport.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.viewport.classList.add("panning");
      pinch = pts.size === 2 ? this.dist(pts) : 0;
    });
    this.viewport.addEventListener("pointermove", (m) => {
      const p = pts.get(m.pointerId);
      if (!p) return;
      const dx = m.clientX - p.x, dy = m.clientY - p.y;
      p.x = m.clientX; p.y = m.clientY;
      if (pts.size === 2) {
        const d = this.dist(pts), c = this.mid(pts);
        if (pinch) this.zoomAt(c.x, c.y, this.zoom * (d / pinch));
        pinch = d;
        this.x += dx / 2; this.y += dy / 2; this.apply();
      } else { this.x += dx; this.y += dy; this.apply(); }
    });
    const end = (e: PointerEvent) => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) this.viewport.classList.remove("panning"); };
    this.viewport.addEventListener("pointerup", end);
    this.viewport.addEventListener("pointercancel", end);
  }

  private dist(pts: Map<number, { x: number; y: number }>) { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }
  private mid(pts: Map<number, { x: number; y: number }>) { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

  zoomAt(cx: number, cy: number, z: number) {
    z = Math.min(3, Math.max(0.1, z));
    const wx = (cx - this.x) / this.zoom, wy = (cy - this.y) / this.zoom;
    this.zoom = z; this.x = cx - wx * z; this.y = cy - wy * z;
    this.apply();
  }

  set(x: number, y: number, zoom: number) { this.x = x; this.y = y; this.zoom = zoom; this.apply(false); }

  apply(notify = true) {
    this.world.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.zoom})`;
    this.onTransform();
    document.getElementById("zoomlabel")!.textContent = Math.round(this.zoom * 100) + "%";
    if (notify) this.onChange();
  }

  /** viewport screen point -> world coords */
  toWorld(sx: number, sy: number) { return { x: (sx - this.x) / this.zoom, y: (sy - this.y) / this.zoom }; }

  /** Centro de la zona libre (sin contar la barra de herramientas) */
  center() { const l = this.left(); return { x: l + (window.innerWidth - l) / 2, y: window.innerHeight / 2 }; }
  /** Lo que ocupa la barra lateral fija: 264 abierta, 56 plegada, nada en pantallas pequeñas (igual que en style.css) */
  left() {
    if (window.innerWidth <= 720 || document.body.classList.contains("focus-mode")) return 0;
    return window.innerWidth > 900 && document.body.classList.contains("sb-open") ? 264 : 56;
  }

  centerOn(px: number, py: number, pw: number, ph: number) {
    const m = this.center();
    this.x = m.x - (px + pw / 2) * this.zoom;
    this.y = m.y - (py + ph / 2) * this.zoom;
    this.apply();
  }

  fit(rects: { x: number; y: number; w: number; h: number }[]) {
    if (!rects.length) return;
    const minX = Math.min(...rects.map((r) => r.x)), minY = Math.min(...rects.map((r) => r.y));
    const maxX = Math.max(...rects.map((r) => r.x + r.w)), maxY = Math.max(...rects.map((r) => r.y + r.h));
    const l = this.left();
    const z = Math.min(1, Math.min((window.innerWidth - l) / (maxX - minX + 80), window.innerHeight / (maxY - minY + 80)));
    this.zoom = Math.max(0.1, z);
    this.x = l + (window.innerWidth - l - (maxX - minX) * this.zoom) / 2 - minX * this.zoom;
    this.y = (window.innerHeight - (maxY - minY) * this.zoom) / 2 - minY * this.zoom;
    this.apply();
  }
}
