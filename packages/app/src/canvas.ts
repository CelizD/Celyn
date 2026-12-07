export class Canvas {
  x = 0; y = 0; zoom = 1;
  viewport = document.getElementById("viewport")!;
  world = document.getElementById("world")!;
  onChange: () => void = () => {};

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

    this.viewport.addEventListener("pointerdown", (e) => {
      if (e.target !== this.viewport && e.target !== this.world) return;
      this.viewport.setPointerCapture(e.pointerId);
      this.viewport.classList.add("panning");
      let lx = e.clientX, ly = e.clientY;
      const move = (m: PointerEvent) => { this.x += m.clientX - lx; this.y += m.clientY - ly; lx = m.clientX; ly = m.clientY; this.apply(); };
      const up = () => { this.viewport.classList.remove("panning"); this.viewport.removeEventListener("pointermove", move); this.viewport.removeEventListener("pointerup", up); };
      this.viewport.addEventListener("pointermove", move);
      this.viewport.addEventListener("pointerup", up);
    });
  }

  zoomAt(cx: number, cy: number, z: number) {
    z = Math.min(3, Math.max(0.1, z));
    const wx = (cx - this.x) / this.zoom, wy = (cy - this.y) / this.zoom;
    this.zoom = z; this.x = cx - wx * z; this.y = cy - wy * z;
    this.apply();
  }

  set(x: number, y: number, zoom: number) { this.x = x; this.y = y; this.zoom = zoom; this.apply(false); }

  apply(notify = true) {
    this.world.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.zoom})`;
    document.getElementById("zoomlabel")!.textContent = Math.round(this.zoom * 100) + "%";
    if (notify) this.onChange();
  }

  /** viewport screen point -> world coords */
  toWorld(sx: number, sy: number) { return { x: (sx - this.x) / this.zoom, y: (sy - this.y) / this.zoom }; }

  centerOn(px: number, py: number, pw: number, ph: number) {
    this.x = window.innerWidth / 2 - (px + pw / 2) * this.zoom;
    this.y = window.innerHeight / 2 - (py + ph / 2) * this.zoom;
    this.apply();
  }

  fit(rects: { x: number; y: number; w: number; h: number }[]) {
    if (!rects.length) return;
    const minX = Math.min(...rects.map((r) => r.x)), minY = Math.min(...rects.map((r) => r.y));
    const maxX = Math.max(...rects.map((r) => r.x + r.w)), maxY = Math.max(...rects.map((r) => r.y + r.h));
    const z = Math.min(1, Math.min(window.innerWidth / (maxX - minX + 80), window.innerHeight / (maxY - minY + 80)));
    this.zoom = Math.max(0.1, z);
    this.x = (window.innerWidth - (maxX - minX) * this.zoom) / 2 - minX * this.zoom;
    this.y = (window.innerHeight - (maxY - minY) * this.zoom) / 2 - minY * this.zoom;
    this.apply();
  }
}
