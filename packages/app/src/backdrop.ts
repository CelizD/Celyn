// Fondo decorativo del lienzo: puntos (por defecto), greca griega, escalonado azteca o liso.
// Se dibuja como mosaico SVG y se mueve y escala con el lienzo.
import { cssVar, onTheme } from "./theme";
import type { Canvas } from "./canvas";

export type Backdrop = "puntos" | "griego" | "azteca" | "ninguno";
export const BACKDROPS: { id: Backdrop; label: string }[] = [
  { id: "puntos", label: "Puntos" }, { id: "griego", label: "Griego (greca)" }, { id: "azteca", label: "Azteca (escalonado)" }, { id: "ninguno", label: "Liso" },
];
const KEY = "kern.backdrop";
const TILE = 48;

/** Cada dibujo ocupa un mosaico de 48×48 que encaja con sus vecinos */
const SHAPES: Record<"griego" | "azteca", (c: string) => string> = {
  // espiral cuadrada de la greca (meandro): cada mosaico es una llave, y juntas forman la cenefa clásica
  griego: (c) => `<path d="M4 44V4H44V36H12V12H36V28H20V20" fill="none" stroke="${c}" stroke-width="3" stroke-linejoin="miter" stroke-linecap="square"/>`,
  // rombos escalonados (xicalcoliuhqui): cuatro escaleras que se unen con las de los mosaicos vecinos
  azteca: (c) => `<path d="M0 24H8V16H16V8H24V0M24 0H32V8H40V16H48V24M0 24H8V32H16V40H24V48M24 48H32V40H40V32H48V24" fill="none" stroke="${c}" stroke-width="3" stroke-linejoin="miter"/><rect x="21" y="21" width="6" height="6" fill="${c}"/>`,
};

export const getBackdrop = (): Backdrop => {
  const v = localStorage.getItem(KEY);
  return v === "griego" || v === "azteca" || v === "ninguno" ? v : "puntos";
};

let canvasRef: Canvas | null = null;

const paint = () => {
  const c = canvasRef; if (!c) return;
  const vp = c.viewport, kind = getBackdrop();
  vp.dataset.backdrop = kind;
  if (kind === "puntos") { vp.style.backgroundImage = vp.style.backgroundSize = vp.style.backgroundPosition = ""; return; }
  if (kind === "ninguno") { vp.style.backgroundImage = "none"; vp.style.backgroundSize = vp.style.backgroundPosition = ""; return; }
  const color = cssVar("--dot") || "#ccc";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}">${SHAPES[kind](color)}</svg>`;
  vp.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  const s = TILE * c.zoom;
  vp.style.backgroundSize = `${s}px ${s}px`;
  vp.style.backgroundPosition = `${c.x}px ${c.y}px`;
};

export function setBackdrop(b: Backdrop) { localStorage.setItem(KEY, b); paint(); }

export function initBackdrop(canvas: Canvas) {
  canvasRef = canvas;
  canvas.onTransform = paint;
  onTheme(paint);
  paint();
}
