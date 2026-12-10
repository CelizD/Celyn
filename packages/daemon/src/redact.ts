// Detecta y tacha secretos habituales (tokens, claves, contraseñas en URLs…) en texto de terminal.
const MASK = "••••••";
const RULES: [RegExp, (m: string, ...g: string[]) => string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, () => `[clave privada ${MASK}]`],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, () => MASK],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, () => MASK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, () => MASK],
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g, () => MASK],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, () => MASK],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, () => MASK],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, () => MASK], // JWT
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi, (_m, k) => `${k} ${MASK}`],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):([^\s@/]+)@/gi, (_m, pre) => `${pre}:${MASK}@`], // usuario:clave@host
  [/\b((?:[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Z0-9_]*)\s*[=:]\s*)(["']?)[^\s"']{6,}\2/g, (_m, pre, q) => `${pre}${q}${MASK}${q}`],
  [/\b(password|passwd|contraseña|secret|token)(["']?\s*[=:]\s*["']?)[^\s"',;]{6,}/gi, (_m, k, sep) => `${k}${sep}${MASK}`],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, fn] of RULES) out = out.replace(re, fn as any);
  return out;
}

/**
 * Tachado en flujo: retiene lo que va después del último salto de línea hasta `holdMs`
 * (así un secreto partido entre dos fragmentos no se cuela) y emite todo ya tachado.
 */
export function makeStreamRedactor(emit: (safe: string) => void, holdMs = 120) {
  let tail = "";
  let timer: NodeJS.Timeout | undefined;
  const flush = () => { clearTimeout(timer); timer = undefined; if (tail) { const t = tail; tail = ""; emit(redact(t)); } };
  return {
    push(data: string) {
      const buf = tail + data;
      const cut = Math.max(buf.lastIndexOf("\n"), buf.lastIndexOf("\r"));
      if (cut >= 0) { tail = buf.slice(cut + 1); emit(redact(buf.slice(0, cut + 1))); } else tail = buf;
      clearTimeout(timer);
      if (tail) timer = setTimeout(flush, holdMs);
    },
    flush,
    discard() { clearTimeout(timer); timer = undefined; tail = ""; },
  };
}
