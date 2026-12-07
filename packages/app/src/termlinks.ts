/** Detección de enlaces en una línea de la terminal: URL y rutas de archivo con línea y columna opcionales. */
export interface LinkHit { start: number; end: number; kind: "url" | "file"; text: string; path?: string; line?: number; col?: number }

const EXTS = "ts|tsx|js|jsx|mjs|cjs|json|md|mdx|py|rs|go|java|kt|c|h|cpp|hpp|cs|rb|php|sh|bash|zsh|yml|yaml|toml|css|scss|less|html|vue|svelte|txt|log|sql|env|lock|xml|gradle|swift|dart|ini|cfg|conf";
const URL_RE = /https?:\/\/[^\s"'<>`)\]}]+/g;
// ruta (con o sin carpetas) + extensión conocida, y opcionalmente :línea[:col] o (línea,col)
const FILE_RE = new RegExp(String.raw`(?<![\w/\\.@-])((?:[A-Za-z]:[\\/])?(?:\.{1,2}[\\/])?(?:[\w@+~.-]+[\\/])*[\w@+-][\w@+.-]*\.(?:${EXTS}))(?![\w])(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))?`, "g");

export function findLinks(line: string): LinkHit[] {
  const hits: LinkHit[] = [];
  const taken: [number, number][] = [];
  for (const m of line.matchAll(URL_RE)) {
    const text = m[0].replace(/[.,;:!?]+$/, "");
    hits.push({ start: m.index!, end: m.index! + text.length, kind: "url", text });
    taken.push([m.index!, m.index! + text.length]);
  }
  for (const m of line.matchAll(FILE_RE)) {
    const start = m.index!, end = start + m[0].length;
    if (taken.some(([a, b]) => start < b && end > a)) continue;
    hits.push({ start, end, kind: "file", text: m[0], path: m[1], line: m[2] ? +m[2] : m[4] ? +m[4] : undefined, col: m[3] ? +m[3] : m[5] ? +m[5] : undefined });
  }
  return hits.sort((a, b) => a.start - b.start);
}
