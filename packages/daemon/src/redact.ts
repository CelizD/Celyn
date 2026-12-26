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

const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
const KEY_END = /-----END [A-Z ]*PRIVATE KEY-----/;
const KEY_MAX = 20_000;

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
  let inKey = false; // dentro de un bloque de clave privada que aún no ha terminado
  let hidden = 0; // caracteres ocultados del bloque actual
  const track = (text: string) => {
    let last = -1;
    for (const m of text.matchAll(KEY_BEGIN)) last = m.index;
    if (last >= 0 && !KEY_END.test(text.slice(last))) { inKey = true; hidden = 0; }
  };
  const send = (text: string) => {
    let rest = text;
    if (inKey) {
      const end = KEY_END.exec(rest);
      // cuerpo de la clave: no se emite. El tope evita que una mención suelta del encabezado deje mudo al visor
      if (!end) { hidden += rest.length; if (hidden > KEY_MAX) inKey = false; return; }
      inKey = false;
      rest = rest.slice(end.index + end[0].length);
    }
    track(rest);
    if (rest) emit(redact(rest));
  };
  // «-----BEGIN PRI» cortado a mitad: si se emite así, el cuerpo de la clave saldría sin tachar. Se espera al resto (con tope)
  const HALF = /-----[A-Z][A-Z ]*-{0,4}$/;
  let waits = 0;
  const onTimer = () => { if (HALF.test(tail) && waits++ < 25) { timer = setTimeout(onTimer, holdMs); return; } flush(); };
  const flush = () => { clearTimeout(timer); timer = undefined; if (tail) { const t = tail; tail = ""; send(t); } };
  return {
    /** Lo que ya había en pantalla antes de conectarse el visor */
    prime: track,
    push(data: string) {
      const buf = tail + data;
      const cut = Math.max(buf.lastIndexOf("\n"), buf.lastIndexOf("\r"));
      if (cut >= 0) { tail = buf.slice(cut + 1); send(buf.slice(0, cut + 1)); } else tail = buf;
      clearTimeout(timer); waits = 0;
      if (tail) timer = setTimeout(onTimer, holdMs);
    },
    flush,
    discard() { clearTimeout(timer); timer = undefined; tail = ""; },
  };
}
