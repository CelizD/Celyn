// Hablar con los agentes: qué se les pide, cómo se reconoce su respuesta y cuándo NO se les puede escribir.
// Se trabaja con lo que se ve en su terminal, así que vale para cualquier agente (claude, codex, aider…).

/** La petición nombra la marca sin los dos puntos: así, al verse escrita en la terminal, no se confunde con la respuesta */
export const VOICE_NOTE = "Al terminar, acaba tu respuesta con una línea que empiece por CELYN_VOZ seguido de dos puntos y un resumen de una a tres frases, en español y sin código: se leerá en voz alta.";

const MARK = /^[^\p{L}\p{N}]*CELYN_VOZ[*_`]*\s*:\s*(.*)$/u;
const EDGE = /^\s*(?:$|[─━│┃╭╰┌└>❯›$#])/u;

/** Último resumen escrito por el agente, o null. Une las líneas que el programa haya partido por el ancho. */
export function findSummary(rows: string[]): string | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = MARK.exec(rows[i]);
    if (!m) continue;
    const parts = [m[1]];
    for (let j = i + 1; j < rows.length && parts.length < 12 && !EDGE.test(rows[j]); j++) parts.push(rows[j].replace(/[│┃]\s*$/u, ""));
    const text = parts.join(" ").replace(/[*`_│┃]+/gu, "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (text.length <= 400) return text;
    const cut = text.slice(0, 400), dot = cut.lastIndexOf(". ");
    return dot > 120 ? cut.slice(0, dot + 1) : cut + "…";
  }
  return null;
}

const ASKING = [/[❯›>]\s*\d+[.)]\s/u, /[[(]\s*y(?:es)?\s*\/\s*n(?:o)?\s*[\])]/i, /\besc to cancel\b/i, /\bpress enter to (?:confirm|continue)\b/i];
/** ¿Está mostrando un menú o una pregunta de permiso? Escribirle ahí y pulsar Intro podría aceptarla. */
export function isAsking(rows: string[]): boolean {
  const last = rows.filter((r) => r.trim()).slice(-15);
  return last.some((r) => ASKING.some((re) => re.test(r)));
}

export interface Seen { status: "working" | "waiting" | "idle" | "done"; rows: string[] }
export type News = { kind: "asking" } | { kind: "result"; text: string } | { kind: "finished" } | null;

/** Sigue un encargo hasta que hay algo que contar. `at` en milisegundos. */
export class Watch {
  private quietSince = 0;
  private asked = false;
  constructor(private before: string | null, private started: number) {}
  look(s: Seen, at: number): News {
    const quiet = s.status !== "working";
    if (!quiet) { this.quietSince = 0; return null; }
    if (s.status !== "done" && isAsking(s.rows)) {
      this.quietSince = 0;
      if (this.asked) return null;
      this.asked = true; return { kind: "asking" };
    }
    this.asked = false;
    if (at - this.started < 2000) return null; // aún no le ha dado tiempo a empezar
    this.quietSince ||= at;
    const text = findSummary(s.rows);
    if (text && text !== this.before) return { kind: "result", text };
    // sin resumen: una pausa larga se da por terminada; una corta puede ser que esté pensando
    return s.status === "done" || at - this.quietSince >= 20_000 ? { kind: "finished" } : null;
  }
}
