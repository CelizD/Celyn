// Fondo decorativo del lienzo: puntos (por defecto), motivos griegos, aztecas y mayas, o liso.
// Se dibuja como mosaico SVG y se mueve y escala con el lienzo.
import { cssVar, onTheme } from "./theme";
import type { Canvas } from "./canvas";
import { getEffect, getDim, getGlass, hasImage, raysImage, renderImage } from "./wallpaper";

const f = (n: number) => n.toFixed(1);
const SW = 2.5;
const line = (c: string, d: string, w = SW) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="miter" stroke-linecap="square"/>`;
const ring = (c: string, x: number, y: number, r: number, w = SW) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c}" stroke-width="${w}"/>`;
const dotc = (c: string, x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const rectc = (c: string, x: number, y: number, w: number, h: number, rx = 0, fill = false) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${fill ? `fill="${c}"` : `fill="none" stroke="${c}" stroke-width="${SW}"`}/>`;

/** Cada dibujo ocupa un mosaico cuadrado que encaja con sus vecinos */
const SHAPES = {
  // espiral cuadrada de la greca (meandro): cada mosaico es una llave, y juntas forman la cenefa clásica
  griego: { tile: 48, draw: (c: string) => line(c, "M4 44V4H44V36H12V12H36V28H20V20", 3) },
  // columnas jónicas: capitel con volutas, fuste acanalado y base
  columnas: { tile: 96, draw: (c: string) =>
    ring(c, 36, 20, 5) + ring(c, 60, 20, 5) + rectc(c, 30, 26, 36, 5) + rectc(c, 34, 31, 28, 44) +
    [41, 48, 55].map((x) => line(c, `M${x} 35V71`, 1.5)).join("") + rectc(c, 30, 75, 36, 5) + rectc(c, 26, 80, 44, 5) },
  // rombos escalonados (xicalcoliuhqui)
  azteca: { tile: 48, draw: (c: string) => line(c, "M0 24H8V16H16V8H24V0M24 0H32V8H40V16H48V24M0 24H8V32H16V40H24V48M24 48H32V40H40V32H48V24", 3) + rectc(c, 21, 21, 6, 6, 0, true) },
  // piedra del sol: disco central, anillo y dieciséis rayos largos y cortos
  sol: { tile: 96, draw: (c: string) => {
    const rays = Array.from({ length: 16 }, (_, i) => {
      const a = (i * Math.PI) / 8, r2 = i % 2 === 0 ? 38 : 31, w = i % 2 === 0 ? 0.16 : 0.12;
      const p = (r: number, da: number) => `${f(48 + Math.cos(a + da) * r)} ${f(48 + Math.sin(a + da) * r)}`;
      return `M${p(22, -w)}L${p(r2, 0)}L${p(22, w)}Z`;
    }).join("");
    return dotc(c, 48, 48, 9) + ring(c, 48, 48, 16) + line(c, rays, 2);
  } },
  // templo escalonado con un sol encima
  piramides: { tile: 96, draw: (c: string) => {
    const ticks = Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return `M${f(48 + Math.cos(a) * 9)} ${f(16 + Math.sin(a) * 9)}L${f(48 + Math.cos(a) * 13)} ${f(16 + Math.sin(a) * 13)}`; }).join("");
    return line(c, "M10 86H86M18 86V74H78V86M26 74V62H70V74M34 62V50H62V62M42 50V38H54V50") + ring(c, 48, 16, 5) + line(c, ticks, 1.5);
  } },
  // serpiente emplumada: cuerpo ondulado con plumas en las crestas, cabeza con ojo y lengua bífida
  serpiente: { tile: 96, draw: (c: string) =>
    [0, 48].map((y) =>
      line(c, `M0 ${36 + y}Q11 ${14 + y} 22 ${36 + y}T44 ${36 + y}T62 ${36 + y}`, 4.5) +
      line(c, `M11 ${22 + y}V${14 + y}M33 ${50 + y}V${58 + y}`, 2) +
      `<path d="M60 ${28 + y}L84 ${36 + y}L60 ${44 + y}Z" fill="${c}"/>` +
      line(c, `M84 ${36 + y}H90M90 ${36 + y}L94 ${33 + y}M90 ${36 + y}L94 ${39 + y}`, 1.5) +
      dotc(cssVar("--bg") || "#fff", 69, 36 + y, 1.6)).join("") },
  // numeral maya trece: tres puntos y dos barras
  maya: { tile: 96, draw: (c: string) => [34, 48, 62].map((x) => dotc(c, x, 24, 4.5)).join("") + rectc(c, 24, 38, 48, 10, 5, true) + rectc(c, 24, 54, 48, 10, 5, true) + line(c, "M8 78H88", 1.5) },
  // nórdico: hileras de zigzag con rombos, como un jersey de punto
  nordico: { tile: 48, draw: (c: string) => line(c, "M0 12L12 0L24 12L36 0L48 12", 2.5) + line(c, "M0 36L12 24L24 36L36 24L48 36", 2.5) + `<path d="M24 14L30 24L24 34L18 24Z" fill="${c}"/>` + dotc(c, 6, 24, 2) + dotc(c, 42, 24, 2) },
  // japonés: olas seigaiha, escamas de arcos concéntricos que se solapan
  japones: { tile: 48, draw: (c: string) => {
    const bg = cssVar("--bg") || "#fff";
    const scale = (cx: number, cy: number) => `<circle cx="${cx}" cy="${cy}" r="24" fill="${bg}"/>` + [24, 17, 10, 4].map((r) => ring(c, cx, cy, r, 2)).join("");
    return [[0, 0], [48, 0], [0, 48], [48, 48], [24, 24]].map(([x, y]) => scale(x, y)).join("");
  } },
  // celta: anillos que se entrelazan en cuadrifolio, con puntos en los huecos
  celta: { tile: 48, draw: (c: string) => [[12, 24], [36, 24], [24, 12], [24, 36]].map(([x, y]) => ring(c, x, y, 12, 3)).join("") + [[0, 0], [48, 0], [0, 48], [48, 48]].map(([x, y]) => dotc(c, x, y, 3.5)).join("") },
  // cyberpunk: pistas de circuito con quiebros a 45° y nodos
  cyberpunk: { tile: 96, draw: (c: string) =>
    line(c, "M0 20H30L42 32H70L82 20H96", 2) + line(c, "M0 74H18L30 62H58L70 74H96", 2) + line(c, "M48 32V62M12 0V20M84 74V96", 2) +
    [[42, 32], [70, 32], [30, 62], [58, 62]].map(([x, y]) => ring(c, x, y, 4, 2)).join("") + [[48, 47]].map(([x, y]) => dotc(c, x, y, 3)).join("") + rectc(c, 6, 40, 14, 8, 2) + rectc(c, 76, 46, 14, 8, 2) },
} as const;

export type Backdrop = "puntos" | keyof typeof SHAPES | "rayos" | "imagen" | "aurora" | "ninguno";
export const BACKDROPS: { id: Backdrop; label: string }[] = [
  { id: "puntos", label: "Puntos" },
  { id: "griego", label: "Griego (greca)" }, { id: "columnas", label: "Griego (columnas)" },
  { id: "azteca", label: "Azteca (escalonado)" }, { id: "sol", label: "Azteca (sol)" }, { id: "piramides", label: "Azteca (pirámides)" }, { id: "serpiente", label: "Azteca (serpiente)" },
  { id: "maya", label: "Maya (números)" },
  { id: "nordico", label: "Nórdico (zigzag)" }, { id: "japones", label: "Japonés (olas seigaiha)" }, { id: "celta", label: "Celta (anillos)" }, { id: "cyberpunk", label: "Cyberpunk (circuitos)" },
  { id: "aurora", label: "Aurora (animado, suave)" },
  { id: "rayos", label: "Rayos (grabado)" }, { id: "imagen", label: "Imagen propia" },
  { id: "ninguno", label: "Liso" },
];
const KEY = "kern.backdrop";

export const getBackdrop = (): Backdrop => {
  const v = localStorage.getItem(KEY);
  return BACKDROPS.some((b) => b.id === v) ? (v as Backdrop) : "puntos";
};

let canvasRef: Canvas | null = null;
let haveImage = false;
let token = 0;
export const imageAvailable = () => haveImage;

/** Fondos a pantalla completa (no se mueven con el lienzo): rayos generados o la imagen propia con su efecto */
async function paintWallpaper(vp: HTMLElement, kind: "rayos" | "imagen") {
  const my = ++token;
  const dark = document.documentElement.dataset.theme === "dark";
  let url: string | null = null;
  if (kind === "rayos") url = raysImage(dark, cssVar("--bg") || (dark ? "#262624" : "#FAF9F5"));
  else url = await renderImage(getEffect());
  if (my !== token) return; // llegó otro cambio mientras se preparaba
  if (!url) { vp.style.backgroundImage = ""; return; }
  const dim = kind === "imagen" ? getDim() / 100 : 0;
  const veil = dark ? `rgba(0,0,0,${dim})` : `rgba(250,249,245,${dim})`;
  vp.style.backgroundImage = dim ? `linear-gradient(${veil},${veil}), url("${url}")` : `url("${url}")`;
  vp.style.backgroundSize = "cover"; vp.style.backgroundPosition = "center"; vp.style.backgroundRepeat = "no-repeat";
}

const paint = () => {
  const c = canvasRef; if (!c) return;
  const vp = c.viewport; let kind = getBackdrop();
  if (kind === "imagen" && !haveImage) kind = "puntos";
  vp.dataset.backdrop = kind;
  vp.style.backgroundRepeat = "";
  if (kind === "puntos") { token++; vp.style.backgroundImage = vp.style.backgroundSize = vp.style.backgroundPosition = ""; return; }
  if (kind === "aurora") { token++; vp.style.backgroundImage = vp.style.backgroundSize = vp.style.backgroundPosition = ""; return; } // lo anima el CSS
  if (kind === "ninguno") { token++; vp.style.backgroundImage = "none"; vp.style.backgroundSize = vp.style.backgroundPosition = ""; return; }
  if (kind === "rayos" || kind === "imagen") { if (vp.dataset.wp !== kind + getEffect() + getDim() + document.documentElement.dataset.theme) { vp.dataset.wp = kind + getEffect() + getDim() + document.documentElement.dataset.theme; void paintWallpaper(vp, kind); } return; }
  vp.dataset.wp = "";
  token++;
  const color = cssVar("--dot") || "#ccc";
  const { tile, draw } = SHAPES[kind];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${tile}" viewBox="0 0 ${tile} ${tile}">${draw(color)}</svg>`;
  vp.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  const s = tile * c.zoom;
  vp.style.backgroundSize = `${s}px ${s}px`;
  vp.style.backgroundPosition = `${c.x}px ${c.y}px`;
};

export function setBackdrop(b: Backdrop) { localStorage.setItem(KEY, b); canvasRef && (canvasRef.viewport.dataset.wp = ""); paint(); }
/** Vuelve a dibujar el fondo (cambió la imagen, el efecto o la atenuación) */
export async function refreshBackdrop() { haveImage = await hasImage(); if (canvasRef) canvasRef.viewport.dataset.wp = ""; paint(); }

export function initBackdrop(canvas: Canvas) {
  canvasRef = canvas;
  canvas.onTransform = paint;
  onTheme(paint);
  if (getGlass()) document.documentElement.dataset.glass = "1";
  paint();
  void refreshBackdrop();
}
