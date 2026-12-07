// Mapa de líneas a partir de un source map (v3): solo hace falta saber qué línea generada corresponde a cuál original.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export interface LineMap { genToOrig: Map<number, number>; origToGen: Map<number, number> }

/** Decodifica "mappings" (VLQ en base 64); las líneas son de base 1 */
export function lineMapFromMappings(mappings: string): LineMap {
  const genToOrig = new Map<number, number>(), origToGen = new Map<number, number>();
  let origLine = 0;
  mappings.split(";").forEach((group, genIdx) => {
    let col = 0; // la columna generada se reinicia en cada línea; no la usamos, pero hay que decodificarla
    for (const seg of group.split(",")) {
      if (!seg) continue;
      const nums: number[] = [];
      let shift = 0, val = 0;
      for (const ch of seg) {
        const d = B64.indexOf(ch);
        val += (d & 31) << shift;
        if (d & 32) shift += 5;
        else { nums.push(val & 1 ? -(val >> 1) : val >> 1); shift = 0; val = 0; }
      }
      col += nums[0];
      if (nums.length >= 4) {
        origLine += nums[2];
        const g = genIdx + 1, o = origLine + 1;
        if (!genToOrig.has(g)) genToOrig.set(g, o);
        if (!origToGen.has(o) || g < origToGen.get(o)!) origToGen.set(o, g);
      }
    }
  });
  return { genToOrig, origToGen };
}

/** Lee un source map embebido (data:application/json;base64,...) */
export function lineMapFromDataUrl(url: string): LineMap | null {
  const m = /^data:application\/json;(?:charset=[^;,]+;)?base64,(.*)$/.exec(url);
  if (!m) return null;
  try { return lineMapFromMappings(JSON.parse(Buffer.from(m[1], "base64").toString("utf8")).mappings ?? ""); } catch { return null; }
}

/** Línea original → línea generada; si esa línea no genera código (tipos, llaves) toma la siguiente que sí */
export function toGenerated(map: LineMap, line: number): number | null {
  for (let l = line, max = line + 200; l <= max; l++) { const g = map.origToGen.get(l); if (g) return g; }
  return null;
}
