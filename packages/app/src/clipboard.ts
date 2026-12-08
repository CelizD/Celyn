// Historial del portapapeles (solo en memoria: se pierde al cerrar, por si copiaste una contraseña) y fragmentos guardados.
export interface Snippet { name: string; text: string }
const MAX = 30, BIG = 20000;
let hist: string[] = [];

export function remember(text: string) {
  text = String(text ?? "");
  if (!text.trim() || text.length > BIG) return;
  hist = [text, ...hist.filter((h) => h !== text)].slice(0, MAX);
}
export const history = () => hist;
export const clearHistory = () => { hist = []; };
export const preview = (t: string, n = 60) => { const one = t.replace(/\s+/g, " ").trim(); return one.length > n ? one.slice(0, n - 1) + "…" : one; };

export function snippets(): Snippet[] {
  try { const a = JSON.parse(localStorage.getItem("kern.snippets") ?? "[]"); return Array.isArray(a) ? a.filter((s) => s && typeof s.name === "string" && typeof s.text === "string") : []; } catch { return []; }
}
export function saveSnippet(name: string, text: string) {
  name = name.trim().slice(0, 60);
  if (!name || !text) return false;
  localStorage.setItem("kern.snippets", JSON.stringify([...snippets().filter((s) => s.name !== name), { name, text }]));
  return true;
}
export function deleteSnippet(name: string) { localStorage.setItem("kern.snippets", JSON.stringify(snippets().filter((s) => s.name !== name))); }

/** Engancha los copiados del navegador y los de navigator.clipboard (terminal, botones de copiar) */
export function watchClipboard() {
  const grab = (e: Event) => {
    const t = e.target as HTMLInputElement | null;
    const sel = t && typeof t.selectionStart === "number" && t.selectionStart !== t.selectionEnd ? t.value.slice(t.selectionStart!, t.selectionEnd!) : String(getSelection() ?? "");
    remember(sel);
  };
  document.addEventListener("copy", grab, true); document.addEventListener("cut", grab, true);
  const cb = navigator.clipboard;
  if (cb?.writeText) { const orig = cb.writeText.bind(cb); cb.writeText = (t: string) => { remember(t); return orig(t); }; }
}
