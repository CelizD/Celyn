import { test, expect } from "vitest";
import { report, dayKey } from "./timelog.js";

test("el informe semanal siempre trae 7 días ordenados, aunque no haya registro", async () => {
  const r = await report("/no/existe/" + Math.random(), 7, new Date(2026, 11, 8));
  expect(r.days).toHaveLength(7);
  expect(r.days[0].day).toBe("2026-12-02");
  expect(r.days[6].day).toBe("2026-12-08");
  expect(r.total).toBe(0);
  expect(dayKey(new Date(2026, 0, 5))).toBe("2027-01-05".replace("2027", "2026"));
});
