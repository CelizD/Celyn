import { test, expect } from "vitest";
import { lineMapFromMappings, toGenerated } from "./sourcemap.js";

test("decodifica líneas del source map y salta las líneas sin código", () => {
  // generada 1 ← original 1; generada 2 ← original 3 (salto +2); generada 3 ← original 4
  const m = lineMapFromMappings("AAAA;AAEA;AACA");
  expect(m.genToOrig.get(1)).toBe(1);
  expect(m.genToOrig.get(2)).toBe(3);
  expect(m.genToOrig.get(3)).toBe(4);
  expect(toGenerated(m, 2)).toBe(2); // la original 2 no genera: usa la siguiente (3 → generada 2)
  expect(toGenerated(m, 4)).toBe(3);
  expect(toGenerated(m, 900)).toBeNull();
});
