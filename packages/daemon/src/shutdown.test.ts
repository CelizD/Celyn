// Apagado ordenado: orden de pasos, idempotencia, tolerancia a fallos y tiempos máximos.
import { test, expect, vi } from "vitest";
import { createShutdown } from "./shutdown.js";

test("ejecuta los pasos en orden, sale una sola vez con código 0 y es idempotente", async () => {
  const order: string[] = []; const exit = vi.fn();
  const sd = createShutdown({ exit, steps: [
    { name: "a", run: async () => { await new Promise((r) => setTimeout(r, 20)); order.push("a"); } },
    { name: "b", run: () => { order.push("b"); } },
  ] });
  const [c1, c2] = await Promise.all([sd("SIGTERM"), sd("SIGINT")]);
  expect(order).toEqual(["a", "b"]);
  expect([c1, c2]).toEqual([0, 0]);
  expect(exit).toHaveBeenCalledTimes(1); expect(exit).toHaveBeenCalledWith(0);
});

test("un paso que falla no impide los siguientes, pero la salida es distinta de cero", async () => {
  const order: string[] = []; const exit = vi.fn(); const log = vi.fn();
  const sd = createShutdown({ exit, log, steps: [
    { name: "roto", run: () => { throw new Error("boom"); } },
    { name: "vaciar", run: () => { order.push("vaciar"); } },
  ] });
  expect(await sd("SIGTERM")).toBe(1);
  expect(order).toEqual(["vaciar"]);
  expect(exit).toHaveBeenCalledWith(1);
  expect(log.mock.calls.flat().join("\n")).toMatch(/roto.*boom/);
});

test("un paso colgado se abandona por su tiempo y no bloquea el vaciado de auditoría", async () => {
  const order: string[] = []; const exit = vi.fn();
  const sd = createShutdown({ exit, stepTimeoutMs: 30, timeoutMs: 2000, steps: [
    { name: "colgado", run: () => new Promise(() => {}) },
    { name: "vaciar", run: () => { order.push("vaciar"); } },
  ] });
  expect(await sd("SIGTERM")).toBe(1);
  expect(order).toEqual(["vaciar"]);
});

test("el tiempo total acota el apagado aunque cada paso sea lento", async () => {
  const exit = vi.fn();
  const sd = createShutdown({ exit, stepTimeoutMs: 1000, timeoutMs: 50, steps: [
    { name: "lento1", run: () => new Promise((r) => setTimeout(r, 300)) },
    { name: "lento2", run: () => new Promise((r) => setTimeout(r, 300)) },
  ] });
  const t0 = Date.now();
  expect(await sd("SIGTERM")).toBe(1);
  expect(Date.now() - t0).toBeLessThan(250);
});
