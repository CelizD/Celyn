// AT-07 (F06.07): auditoría verificable y persistencia que sobrevive a interrupciones, discos llenos y copias corruptas.
import { test, expect, beforeAll, vi, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let home = "";
// Los modos POSIX no existen en NTFS (stat devuelve 0o666): la comprobación 0600 solo aplica fuera de Windows (límite documentado en el doc 24).
const expectPrivate = async (p: string) => { if (process.platform !== "win32") expect((await fs.stat(p)).mode & 0o777).toBe(0o600); };
beforeAll(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), "kern-at07-")); process.env.KERN_HOME = home; process.env.KERN_AUDIT_MAX_BYTES = "2048"; process.env.KERN_AUDIT_KEEP = "3"; });
afterEach(() => vi.restoreAllMocks());

test("auditoría: permisos 0600, cadena verificable, manipulación detectada y un campo 'h' del llamador no la rompe", async () => {
  const a = await import("./audit.js");
  for (let i = 0; i < 5; i++) await a.audit("evento." + i, { i, h: "falso", prev: "falso" }, "127.0.0.1");
  await expectPrivate(path.join(home, "audit.log"));
  expect(await a.verifyAudit()).toMatchObject({ ok: true, chained: 5, brokenAt: null });
  const lines = (await fs.readFile(path.join(home, "audit.log"), "utf8")).split("\n").filter(Boolean);
  // 1) alterar un evento
  const tampered = [...lines]; tampered[2] = tampered[2].replace("evento.2", "evento.X");
  await fs.writeFile(path.join(home, "audit.log"), tampered.join("\n") + "\n");
  expect(await a.verifyAudit()).toMatchObject({ ok: false, brokenAt: 3 });
  // 2) borrar una línea intermedia
  await fs.writeFile(path.join(home, "audit.log"), [lines[0], lines[1], lines[3], lines[4]].join("\n") + "\n");
  expect((await a.verifyAudit()).ok).toBe(false);
  // 3) línea ilegible: se informa, no se pierde el resto
  await fs.writeFile(path.join(home, "audit.log"), lines[0] + "\n{roto\n");
  expect((await a.readAudit()).map((e: any) => e.event)).toEqual(["evento.0", "audit.corrupt-line"]);
  expect((await a.verifyAudit()).ok).toBe(false);
});

test("auditoría: rota por tamaño sin perder la cadena, escrituras concurrentes serializadas y fallos observables", async () => {
  const a = await import("./audit.js");
  await fs.rm(path.join(home, "audit.log"), { force: true }); a._resetAudit();
  await Promise.all(Array.from({ length: 50 }, (_, i) => a.audit("masivo", { i, pad: "x".repeat(60) })));
  const names = (await fs.readdir(home)).filter((n) => n.startsWith("audit.log")).sort();
  expect(names).toContain("audit.log.1");
  expect(names.length).toBeLessThanOrEqual(4); // actual + 3 rotadas
  expect((await a.verifyAudit()).ok).toBe(true);
  await expectPrivate(path.join(home, "audit.log.1"));
  // disco lleno / fallo de E/S: no lanza, queda contado y visible, y se recupera después
  vi.spyOn(fs, "open").mockRejectedValueOnce(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }));
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(a.audit("sin.espacio")).resolves.toBeUndefined();
  expect(a.auditStatus()).toMatchObject({ failures: 1 }); expect(a.auditStatus().lastError).toMatch(/ENOSPC/); expect(err).toHaveBeenCalled();
  await a.audit("recuperado"); expect((await a.verifyAudit()).ok).toBe(true);
}, 30_000); // cada evento hace fsync; en runners de Windows con carga el límite por defecto (5 s) quedaba al límite

test("escritura atómica: una interrupción (rename falla) o disco lleno conserva el original y no deja temporales", async () => {
  const { atomicPrivateWrite } = await import("./atomic.js");
  const f = path.join(home, "critico.json");
  await atomicPrivateWrite(f, '{"v":1}');
  vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("interrumpido"));
  await expect(atomicPrivateWrite(f, '{"v":2}')).rejects.toThrow("interrumpido");
  expect(await fs.readFile(f, "utf8")).toBe('{"v":1}');
  vi.restoreAllMocks();
  const real = fs.open.bind(fs);
  vi.spyOn(fs, "open").mockImplementationOnce(async (...args: any[]) => { const h: any = await (real as any)(...args); h.writeFile = async () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); }; return h; });
  await expect(atomicPrivateWrite(f, '{"v":3}')).rejects.toThrow("ENOSPC");
  expect(await fs.readFile(f, "utf8")).toBe('{"v":1}');
  expect((await fs.readdir(home)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test("ajustes: un settings.json corrupto se conserva como .corrupt-* antes de reescribirlo y la escritura es atómica", async () => {
  const { updateSettings } = await import("./settings.js");
  await fs.writeFile(path.join(home, "settings.json"), "{ROTO");
  const s = await updateSettings({ historyDays: 7 });
  expect(s.historyDays).toBe(7);
  const bad = (await fs.readdir(home)).filter((n) => n.startsWith("settings.json.corrupt-"));
  expect(bad.length).toBe(1);
  expect(await fs.readFile(path.join(home, bad[0]), "utf8")).toBe("{ROTO");
  expect(JSON.parse(await fs.readFile(path.join(home, "settings.json"), "utf8")).historyDays).toBe(7);
  await expectPrivate(path.join(home, "settings.json"));
});

test("backup: manifiesto SHA-256; una copia manipulada, incompleta o con JSON inválido se rechaza sin tocar los datos; una interrupción no deja copia a medias", async () => {
  const { makeBackup, restoreBackup, listBackups, verifyBackup } = await import("./backup.js");
  await fs.mkdir(path.join(home, "layouts"), { recursive: true });
  await fs.writeFile(path.join(home, "layouts", "uno.json"), '{"a":1}');
  await fs.writeFile(path.join(home, "settings.json"), '{"historyDays":5}');
  const b = (await makeBackup({ force: true, now: new Date(2026, 5, 1, 10, 0, 0) })).name!;
  expect((await verifyBackup(b)).legacy).toBe(false);
  const dir = path.join(home, "backups", b);
  // manipulada: cambia el contenido pero sigue siendo JSON válido
  await fs.writeFile(path.join(dir, "settings.json"), '{"historyDays":999}');
  await expect(restoreBackup(b)).rejects.toThrow(/huella|no coincide/);
  expect(JSON.parse(await fs.readFile(path.join(home, "settings.json"), "utf8")).historyDays).toBe(5); // original intacto
  // incompleta: falta un archivo registrado
  await fs.writeFile(path.join(dir, "settings.json"), '{"historyDays":5}');
  await fs.rm(path.join(dir, "layouts", "uno.json"));
  await expect(restoreBackup(b)).rejects.toThrow(/falta/);
  // manifiesto ilegible
  await fs.writeFile(path.join(dir, "manifest.json"), "{x");
  await expect(restoreBackup(b)).rejects.toThrow(/manifiesto/);
  // interrupción durante la copia: no aparece ninguna copia nueva ni queda staging
  const before = (await listBackups()).length;
  vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("interrumpido"));
  await expect(makeBackup({ force: true, now: new Date(2026, 5, 2, 10, 0, 0) })).rejects.toThrow("interrumpido");
  vi.restoreAllMocks();
  expect((await listBackups()).length).toBe(before);
  expect((await fs.readdir(path.join(home, "backups"))).filter((n) => n.startsWith(".tmp-"))).toEqual([]);
});

test("backup heredado (sin manifiesto) sigue restaurándose pero se marca como heredado", async () => {
  const { makeBackup, restoreBackup } = await import("./backup.js");
  await fs.writeFile(path.join(home, "settings.json"), '{"historyDays":11}');
  const n = (await makeBackup({ force: true, now: new Date(2026, 6, 1, 10, 0, 0) })).name!;
  await fs.rm(path.join(home, "backups", n, "manifest.json"));
  await fs.writeFile(path.join(home, "settings.json"), '{"historyDays":1}');
  const r = await restoreBackup(n);
  expect(r.legacy).toBe(true);
  expect(JSON.parse(await fs.readFile(path.join(home, "settings.json"), "utf8")).historyDays).toBe(11);
});

test("flushAudit espera a los eventos pendientes: ninguno se pierde al apagar", async () => {
  const a = await import("./audit.js");
  for (let i = 0; i < 20; i++) void a.audit("pendiente." + i, { i }); // sin await: quedan en cola
  await a.flushAudit();
  const evs = (await a.readAudit(1000)) as { event: string }[];
  // el archivo actual puede haber rotado (límite de 2 KiB en esta prueba): los del final deben ser contiguos y acabar en el 19
  const n = evs.filter((e) => e.event.startsWith("pendiente.")).map((e) => Number(e.event.split(".")[1]));
  expect(n.length).toBeGreaterThan(0);
  expect(n).toEqual(Array.from({ length: n.length }, (_, i) => 20 - n.length + i));
  expect(evs.at(-1)?.event).toBe("pendiente.19");
  expect(await a.verifyAudit()).toMatchObject({ ok: true });
});
