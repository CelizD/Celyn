import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { cleanLine, toLines, exportSession, HISTORY_DIR } from "./history.js";

describe("history", () => {
  it("cleanLine quita colores, OSC y se queda con el último tramo de una barra de progreso", () => {
    expect(cleanLine("\x1b[31mrojo\x1b[0m texto")).toBe("rojo texto");
    expect(cleanLine("\x1b]0;título\x07hola")).toBe("hola");
    expect(cleanLine("echo hola\r")).toBe("echo hola");
    expect(cleanLine("10%\r50%\r100% listo")).toBe("100% listo");
  });
  it("toLines une fragmentos partidos y asigna la hora en que se completó la línea", () => {
    const lines = toLines([{ t: 1, d: "ho" }, { t: 2, d: "la\nmun" }, { t: 3, d: "do\nsin-fin" }]);
    expect(lines).toEqual([{ t: 2, text: "hola" }, { t: 3, text: "mundo" }, { t: 3, text: "sin-fin" }]);
  });
  it("exporta a Markdown con una valla que no se rompe aunque la salida tenga ```", async () => {
    fs.mkdirSync(HISTORY_DIR, { recursive: true });
    const t = Date.UTC(2026, 0, 2, 3, 4, 5);
    fs.writeFileSync(`${HISTORY_DIR}/md-test.jsonl`, JSON.stringify({ t, d: "npm test\n```js\nok\n```\n" }) + "\n");
    const md = await exportSession("md-test", "md");
    expect(md).toMatch(/^# Sesión de terminal md-test\n\n- Periodo: 2026-01-02 03:04:05 a /);
    expect(md).toContain("````text\n[03:04:05] npm test\n[03:04:05] ```js");
    expect(md.trimEnd().endsWith("````")).toBe(true);
    fs.rmSync(`${HISTORY_DIR}/md-test.jsonl`);
  });
});
