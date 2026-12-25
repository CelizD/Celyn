// Fondos con imagen: una imagen propia (guardada en este navegador, en IndexedDB) con efectos de grabado,
// y un fondo generado de rayos. Nada sale del equipo.
export type Effect = "original" | "grabado" | "duotono" | "punteado";
export const EFFECTS: { id: Effect; label: string }[] = [
  { id: "original", label: "Original" }, { id: "grabado", label: "Grabado (grises)" },
  { id: "duotono", label: "Duotono azul" }, { id: "punteado", label: "Punteado azul" },
];

const ls = (k: string, d: string) => localStorage.getItem(k) ?? d;
export const getEffect = (): Effect => (EFFECTS.some((e) => e.id === ls("kern.wp.effect", "")) ? (ls("kern.wp.effect", "") as Effect) : "grabado");
export const setEffect = (e: Effect) => localStorage.setItem("kern.wp.effect", e);
/** Cuánto se atenúa la imagen para que se lea la interfaz (0–85) */
export const getDim = () => Math.min(85, Math.max(0, Number(ls("kern.wp.dim", "45")) || 0));
export const setDim = (n: number) => localStorage.setItem("kern.wp.dim", String(Math.min(85, Math.max(0, Math.round(n)))));
export const getGlass = () => localStorage.getItem("kern.glass") === "1";
export function setGlass(on: boolean) {
  localStorage.setItem("kern.glass", on ? "1" : "0");
  if (on) document.documentElement.dataset.glass = "1"; else delete document.documentElement.dataset.glass;
  window.dispatchEvent(new CustomEvent("kern:theme", { detail: document.documentElement.dataset.theme })); // terminales y editores se repintan
}

// ---------- IndexedDB ----------
const db = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open("kern", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const kv = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
  const d = await db();
  return new Promise<T>((res, rej) => { const r = f(d.transaction("kv", mode).objectStore("kv")); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
};
const getBlob = () => kv<Blob | undefined>("readonly", (s) => s.get("wallpaper"));
export const hasImage = async () => { try { return !!(await getBlob()); } catch { return false; } };
export async function clearImage() { await kv("readwrite", (s) => s.delete("wallpaper")); forget(); }

/** Reduce la imagen (lado mayor 2400 px) y la guarda */
export async function saveImage(file: Blob) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo leer la imagen"))), "image/jpeg", 0.88));
  await kv("readwrite", (s) => s.put(blob, "wallpaper"));
  forget();
}

/** Abre el selector de archivos y guarda la imagen elegida; false si se cancela */
export function pickImage(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = "image/*"; i.style.display = "none";
    i.addEventListener("change", async () => {
      const f = i.files?.[0]; i.remove();
      if (!f) return resolve(false);
      try { await saveImage(f); resolve(true); } catch (e) { reject(e); }
    });
    i.addEventListener("cancel", () => { i.remove(); resolve(false); });
    document.body.append(i); i.click();
  });
}

// ---------- efectos ----------
const bayer = (n: number): number[] => (n === 1 ? [0] : (() => { const m = bayer(n / 2), o: number[] = new Array(n * n); const h = n / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) o[y * n + x] = 4 * m[(y % h) * h + (x % h)] + [[0, 2], [3, 1]][Math.floor(y / h)][Math.floor(x / h)]; return o; })());
const B8 = bayer(8);
const mix = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Aplica el efecto a los píxeles (modifica `d` en su sitio) */
export function applyEffect(d: Uint8ClampedArray, w: number, h: number, effect: Effect) {
  if (effect === "original") return;
  const lum = new Float32Array(w * h), hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) { lum[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]; hist[Math.min(255, lum[i] | 0)]++; }
  // niveles automáticos: descarta el 2 % más oscuro y más claro para aprovechar todo el rango
  const cut = (frac: number) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= lum.length * frac) return v; } return 255; };
  const lo = cut(0.02), hi = Math.max(lo + 1, cut(0.98));
  const DARK = [10, 10, 120], LIGHT = [196, 188, 172];
  for (let i = 0, p = 0, y = 0; y < h; y++) for (let x = 0; x < w; x++, i++, p += 4) {
    const t = Math.min(1, Math.max(0, (lum[i] - lo) / (hi - lo)));
    const g = Math.pow(t, 0.9);
    let c: number[];
    if (effect === "grabado") { const v = g * 255; c = [v, v, v]; }
    else if (effect === "duotono") c = mix(DARK, LIGHT, g);
    else c = g > (B8[(y % 8) * 8 + (x % 8)] + 0.5) / 64 ? LIGHT : [14, 14, 150];
    d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
  }
}

// Cache per effect and image generation. Concurrent paints share a promise, so one
// render never revokes a URL another paint is about to display.
const cached = new Map<Effect, string>();
const pending = new Map<Effect, Promise<string | null>>();
let generation = 0;
function forget() {
  generation++;
  for (const url of cached.values()) URL.revokeObjectURL(url);
  cached.clear();
  pending.clear();
}

/** Imagen guardada con el efecto aplicado, como URL de objeto (null si no hay imagen) */
export function renderImage(effect: Effect): Promise<string | null> {
  const url = cached.get(effect);
  if (url) return Promise.resolve(url);
  const running = pending.get(effect);
  if (running) return running;
  const current = generation;
  const job = renderEffect(effect, current).finally(() => {
    if (pending.get(effect) === job) pending.delete(effect);
  });
  pending.set(effect, job);
  return job;
}
async function renderEffect(effect: Effect, current: number): Promise<string | null> {
  const blob = await getBlob(); if (!blob || current !== generation) return null;
  let out: Blob = blob;
  if (effect !== "original") {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext("2d")!; ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    applyEffect(img.data, c.width, c.height, effect);
    ctx.putImageData(img, 0, 0);
    out = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo aplicar el efecto"))), effect === "punteado" ? "image/png" : "image/jpeg", 0.9));
  }
  if (current !== generation) return null;
  const url = URL.createObjectURL(out);
  cached.set(effect, url);
  return url;
}

// ---------- rayos generados ----------
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Abanico de rayos finos en haces, con una corona de marcas alrededor del centro, al estilo de un grabado */
export function raysImage(dark: boolean, bg: string, W = 1800, H = 1100): string {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d")!, r = rng(7);
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const ink = dark ? "232,228,214" : "38,36,32";
  const cx = W * 0.5, cy = H * 0.56;
  const glow = g.createRadialGradient(cx, cy, 0, cx, cy, H * 0.55);
  glow.addColorStop(0, `rgba(${ink},${dark ? 0.16 : 0.1})`); glow.addColorStop(1, `rgba(${ink},0)`);
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  // corona: marcas radiales cortas
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2, r1 = H * 0.36 + r() * 6, r2 = r1 + H * (0.05 + r() * 0.09 * (Math.sin(i * 0.31) * 0.5 + 0.6));
    g.strokeStyle = `rgba(${ink},${0.35 + r() * 0.4})`; g.lineWidth = 1 + r() * 0.8;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.92); g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2 * 0.92); g.stroke();
  }
  // haces: cada uno nace en un punto y se abre hacia afuera
  const origins: [number, number][] = [[0.2, 0.34], [0.8, 0.3], [0.12, 0.78], [0.9, 0.7], [0.5, 0.06]];
  for (const [ox, oy] of origins) {
    const x0 = W * ox, y0 = H * oy, base = Math.atan2(y0 - cy, x0 - cx);
    for (let i = 0; i < 46; i++) {
      const a = base + (r() - 0.5) * 0.5, len = H * (0.45 + r() * 0.75);
      g.strokeStyle = `rgba(${ink},${0.3 + r() * 0.55})`; g.lineWidth = 0.7 + r() * 1.1;
      g.beginPath(); g.moveTo(x0 + (r() - 0.5) * 8, y0 + (r() - 0.5) * 8); g.lineTo(x0 + Math.cos(a) * len, y0 + Math.sin(a) * len); g.stroke();
    }
  }
  // grano fino, como la trama de un grabado
  const grain = g.getImageData(0, 0, W, H), d = grain.data;
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(grain, 0, 0);
  return c.toDataURL("image/jpeg", 0.9);
}
