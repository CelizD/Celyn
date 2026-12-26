export type Theme = "light" | "dark";
const KEY = "kern.theme";

export const getTheme = (): Theme => (document.documentElement.dataset.theme as Theme) || "light";
export const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/** Alto contraste: se combina con el tema claro u oscuro y se guarda aparte */
const CKEY = "kern.contrast";
export const getContrast = () => document.documentElement.dataset.contrast === "high";
export function setContrast(on: boolean, save = true) {
  if (on) document.documentElement.dataset.contrast = "high"; else delete document.documentElement.dataset.contrast;
  if (save) localStorage.setItem(CKEY, on ? "1" : "0");
  window.dispatchEvent(new CustomEvent("kern:theme", { detail: getTheme() }));
}
/** Tema de Monaco según claro/oscuro y alto contraste */
export const monacoTheme = () => (getContrast() ? (getTheme() === "dark" ? "hc-black" : "hc-light") : getTheme() === "dark" ? "vs-dark" : "vs");

export function setTheme(t: Theme, save = true) {
  document.documentElement.dataset.theme = t;
  if (save) localStorage.setItem(KEY, t);
  window.dispatchEvent(new CustomEvent("kern:theme", { detail: t }));
}
/** Paleta de color: "celyn" es la normal (sin atributo); "calido" es el aspecto anterior */
export const PALETTES = ["celyn", "calido", "oceano", "bosque", "violeta", "rosa", "grafito"] as const;
export type Palette = (typeof PALETTES)[number];
const PKEY = "kern.palette";
export const getPalette = (): Palette => { const v = localStorage.getItem(PKEY); return (PALETTES as readonly string[]).includes(v ?? "") ? (v as Palette) : "celyn"; };
export function setPalette(p: Palette, save = true) {
  if (p === "celyn") delete document.documentElement.dataset.palette; else document.documentElement.dataset.palette = p;
  if (save) localStorage.setItem(PKEY, p);
  window.dispatchEvent(new CustomEvent("kern:theme", { detail: getTheme() }));
}
export type ThemeMode = "manual" | "system" | "time";
const MODE = "kern.themeMode";
export const getThemeMode = (): ThemeMode => {
  const m = localStorage.getItem(MODE);
  return m === "system" || m === "time" || m === "manual" ? m : localStorage.getItem(KEY) ? "manual" : "system";
};
/** Claro de 7:00 a 19:00 */
const byClock = (): Theme => { const h = new Date().getHours(); return h >= 7 && h < 19 ? "light" : "dark"; };
const bySystem = (): Theme => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

function applyMode() {
  const m = getThemeMode();
  if (m === "system") setTheme(bySystem(), false);
  else if (m === "time") setTheme(byClock(), false);
}
export function setThemeMode(m: ThemeMode) {
  localStorage.setItem(MODE, m);
  if (m === "manual") localStorage.setItem(KEY, getTheme()); else applyMode();
}
/** Alternar a mano pasa a modo manual */
export const toggleTheme = () => { localStorage.setItem(MODE, "manual"); setTheme(getTheme() === "dark" ? "light" : "dark"); };

/** Tema guardado, o automático (sistema / horario) según el modo elegido */
export function initTheme() {
  setPalette(getPalette(), false);
  const c = localStorage.getItem(CKEY);
  if (c === "1" || (c === null && matchMedia("(prefers-contrast: more)").matches)) setContrast(true, false);
  const m = getThemeMode();
  const saved = localStorage.getItem(KEY) as Theme | null;
  setTheme(m === "manual" ? saved ?? bySystem() : m === "time" ? byClock() : bySystem(), false);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (getThemeMode() === "system") applyMode(); });
  setInterval(() => { if (getThemeMode() === "time") applyMode(); }, 60_000);
}

/** Devuelve la función para dejar de escuchar (hay que llamarla al cerrar el panel) */
export const onTheme = (cb: (t: Theme) => void) => {
  const h = (e: Event) => cb((e as CustomEvent<Theme>).detail);
  window.addEventListener("kern:theme", h);
  return () => window.removeEventListener("kern:theme", h);
};

const LIGHT_ANSI = {
  black: "#141413", red: "#b3261e", green: "#1e7a34", yellow: "#8a6100", blue: "#1f5fbf", magenta: "#8e3b9e", cyan: "#11787a", white: "#6b6a63",
  brightBlack: "#73726c", brightRed: "#d0372d", brightGreen: "#2a9a45", brightYellow: "#a87800", brightBlue: "#3a78d8", brightMagenta: "#a94fb8", brightCyan: "#1b9496", brightWhite: "#141413",
};

const DARK_ANSI = {
  red: "#ff8a80", green: "#8bd99a", yellow: "#e8c26a", blue: "#7fb2ff", magenta: "#d6a2e8", cyan: "#6fd3d6",
  brightRed: "#ffb0a8", brightGreen: "#a9eab5", brightYellow: "#f3d68e", brightBlue: "#a5c9ff", brightMagenta: "#e6bff2", brightCyan: "#98e3e5",
};

/** Tema de xterm a partir de las variables CSS (y paleta ANSI legible sobre fondo claro) */
export function xtermTheme() {
  // con paneles translúcidos el fondo de la terminal también lo es (hace falta allowTransparency en xterm)
  const glass = document.documentElement.dataset.glass === "1";
  const bg = cssVar("--panel");
  const solid = /^#[0-9a-f]{6}$/i.test(bg) ? bg : "#000000";
  const rgba = `rgba(${parseInt(solid.slice(1, 3), 16)},${parseInt(solid.slice(3, 5), 16)},${parseInt(solid.slice(5, 7), 16)},0.55)`;
  return {
    background: glass ? rgba : bg, foreground: cssVar("--text"), cursor: cssVar("--accent"), cursorAccent: cssVar("--panel"),
    selectionBackground: cssVar("--accent-soft"), ...(getTheme() === "light" ? LIGHT_ANSI : DARK_ANSI),
  };
}
