import { test, expect } from "vitest";
import { cleanTasks, summaryText } from "./tasks.js";

test("limpia tareas: sin vacías, sin ids repetidos, texto acotado", () => {
  const t = cleanTasks([{ id: "a", text: "  uno ", done: 1 }, { id: "a", text: "repetida" }, { id: "b", text: "" }, { id: "c", text: "x".repeat(900) }, null]);
  expect(t.map((x) => x.id)).toEqual(["a", "c"]);
  expect(t[0]).toMatchObject({ text: "uno", done: true });
  expect(t[1].text).toHaveLength(500);
  expect(cleanTasks("no")).toEqual([]);
});

test("el resumen habla en singular y plural, y dice cuando todo está limpio", () => {
  expect(summaryText("kern", { branch: "main", ahead: 1, behind: 0, changes: 3, todos: 0, tasks: 2 }, 9)).toBe("Buenos días. kern, en la rama main: 1 commit sin subir, 3 archivos con cambios, 2 tareas pendientes.");
  expect(summaryText("kern", { branch: "", ahead: 0, behind: 0, changes: 0, todos: 0, tasks: 0 }, 22)).toBe("Buenas noches. kern: todo limpio, nada pendiente.");
});
