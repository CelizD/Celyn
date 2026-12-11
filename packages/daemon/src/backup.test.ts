import { test, expect, beforeAll } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let home = "";
beforeAll(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), "kern-bk-")); process.env.KERN_HOME = home; });

test("copia solo configuración (nunca secretos), no repite si nada cambió, poda y restaura", async () => {
  const { makeBackup, listBackups, restoreBackup } = await import("./backup.js");
  await fs.mkdir(path.join(home, "layouts"), { recursive: true });
  await fs.writeFile(path.join(home, "layouts", "uno.json"), '{"a":1}');
  await fs.writeFile(path.join(home, "settings.json"), '{"historyDays":5}');
  await fs.writeFile(path.join(home, "secrets.json"), "TOP-SECRET"); await fs.writeFile(path.join(home, "master.key"), "KEY");
  const a = await makeBackup({ now: new Date(2026, 0, 1, 10, 0, 0) });
  expect(a.files).toBe(2);
  const bk = path.join(home, "backups", a.name!);
  expect((await fs.readdir(bk)).sort()).toEqual(["layouts", "manifest.json", "settings.json"]);
  expect((await makeBackup({ now: new Date(2026, 0, 1, 11, 0, 0) })).name).toBeNull(); // sin cambios
  await fs.writeFile(path.join(home, "layouts", "uno.json"), '{"a":2}');
  for (let i = 0; i < 4; i++) { await fs.writeFile(path.join(home, "layouts", "uno.json"), `{"a":${3 + i}}`); await makeBackup({ keep: 3, now: new Date(2026, 0, 2 + i, 9, 0, 0) }); }
  expect((await listBackups()).length).toBe(3);
  const first = (await listBackups())[2].name;
  await fs.writeFile(path.join(home, "layouts", "uno.json"), "ROTO");
  const r = await restoreBackup(first);
  expect(r.restored).toBe(2);
  expect(await fs.readFile(path.join(home, "layouts", "uno.json"), "utf8")).not.toBe("ROTO");
  expect(await fs.readFile(path.join(home, "secrets.json"), "utf8")).toBe("TOP-SECRET");
  await expect(restoreBackup("../x")).rejects.toThrow();
});

test("AT-07: backup corrupto o manifiesto ausente no modifica el destino", async () => {
  const { makeBackup, restoreBackup } = await import("./backup.js");
  const file = path.join(home, "settings.json");
  await fs.writeFile(file, '{"historyDays":15}');
  const a = await makeBackup({ force: true });
  const folder = path.join(home, "backups", a.name!);
  await fs.writeFile(file, '{"historyDays":21}');
  await fs.writeFile(path.join(folder, "settings.json"), '{"historyDays":99}');
  await expect(restoreBackup(a.name!)).rejects.toThrow(/Integridad/);
  expect(await fs.readFile(file, "utf8")).toBe('{"historyDays":21}');
  await fs.rm(path.join(folder, "manifest.json"));
  await expect(restoreBackup(a.name!)).rejects.toThrow(/Manifiesto/);
  expect(await fs.readFile(file, "utf8")).toBe('{"historyDays":21}');
});
