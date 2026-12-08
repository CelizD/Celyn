import { test, expect } from "vitest";
import { watchForeground, type PtyEvent } from "./pty.js";

test("avisa de un comando largo y de cuando termina, y no de los cortos", async () => {
  let fg = "/bin/bash";
  const evs: PtyEvent[] = [];
  const stop = watchForeground(() => fg, (e) => evs.push(e), { every: 20, minBusy: 80 });
  await new Promise((r) => setTimeout(r, 50));
  fg = "sleep"; await new Promise((r) => setTimeout(r, 50)); fg = "/bin/bash"; // corto: sin aviso
  await new Promise((r) => setTimeout(r, 60));
  expect(evs).toEqual([]);
  fg = "npm"; await new Promise((r) => setTimeout(r, 200));
  expect(evs).toEqual([{ type: "busy", name: "npm" }]);
  fg = "/bin/bash"; await new Promise((r) => setTimeout(r, 60));
  stop();
  expect(evs[1]).toMatchObject({ type: "done", name: "npm" });
  expect(evs).toHaveLength(2);
});
