import { describe, it, expect } from "vitest";
import { cleanLine, toLines } from "./history.js";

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
});
