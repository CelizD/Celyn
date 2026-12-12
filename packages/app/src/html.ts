// Escape y coerciones para construir HTML con innerHTML (F06.08 triaje XSS).
// Una sola implementación: escapa & < > " ' para ser seguro tanto en texto como en atributos entre comillas simples o dobles.
const MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => MAP[c]!);
/** Número finito o 0: para interpolar valores que deberían ser numéricos pero llegan de una API externa. */
export const num = (x: unknown): number => (typeof x === "number" || typeof x === "string") && Number.isFinite(Number(x)) && String(x).trim() !== "" ? Number(x) : 0;
/** Solo http(s): una URL de una API externa nunca debe abrirse con javascript:, data:, file: u otros esquemas. */
export function safeUrl(u: unknown): string | null {
  try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch { return null; }
}
/** Abre una URL externa solo si es http(s), sin dar acceso a window.opener. */
export function openExternal(u: unknown): boolean { const s = safeUrl(u); if (!s) return false; window.open(s, "_blank", "noopener,noreferrer"); return true; }
