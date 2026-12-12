// Política de actualizaciones: nada se descarga ni instala sin consentimiento, nunca se baja de versión y las compilaciones locales no se actualizan solas.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
const { isNewerStable, disabledReason, setupUpdates, LOCAL_BUILD_VERSION } = createRequire(import.meta.url)("../desktop/updates.cjs");

const tick = () => new Promise((r) => setImmediate(r));
function fake() {
  const u = new EventEmitter(); u.calls = []; u.autoDownload = true; u.autoInstallOnAppQuit = true; u.allowDowngrade = true; u.allowPrerelease = true;
  u.downloadUpdate = async () => { u.calls.push("download"); }; u.quitAndInstall = () => u.calls.push("install"); u.checkForUpdates = async () => { u.calls.push("check"); };
  return u;
}
const setup = (answers, version = "0.2.0") => { const u = fake(), asked = []; const ask = async (o) => { asked.push(o); return answers.shift() ?? 1; }; setupUpdates({ updater: u, ask, version }); return { u, asked }; };

test("al configurar: sin descarga ni instalación automáticas, sin bajar de versión ni prelanzamientos", () => {
  const { u } = setup([]);
  assert.equal(u.autoDownload, false); assert.equal(u.autoInstallOnAppQuit, false); assert.equal(u.allowDowngrade, false); assert.equal(u.allowPrerelease, false);
});
test("una versión nueva solo se descarga si la persona acepta; si dice «Ahora no», no pasa nada", async () => {
  let { u, asked } = setup([0]);
  u.emit("update-available", { version: "0.3.0" }); await tick();
  assert.equal(asked.length, 1); assert.match(asked[0].message, /0\.3\.0.*tienes 0\.2\.0/); assert.deepEqual(u.calls, ["download"]);
  ({ u, asked } = setup([1]));
  u.emit("update-available", { version: "0.3.0" }); await tick();
  assert.deepEqual(u.calls, []);
});
test("descargada: solo se instala si elige reiniciar; «Más tarde» no instala", async () => {
  let { u, asked } = setup([0]);
  u.emit("update-downloaded", { version: "0.3.0" }); await tick();
  assert.deepEqual(u.calls, ["install"]); assert.match(asked[0].detail, /cerrar Celyn no la instala/);
  ({ u } = setup([1]));
  u.emit("update-downloaded", { version: "0.3.0" }); await tick();
  assert.deepEqual(u.calls, []);
});
test("nunca se ofrece una versión igual, anterior, prelanzamiento o ilegible (la oferta vieja de v0.1.1 sobre 0.2.0)", async () => {
  for (const v of ["0.2.0", "0.1.1", "0.0.9", "0.3.0-rc1", "basura", undefined]) {
    const { u, asked } = setup([0]);
    u.emit("update-available", { version: v }); u.emit("update-downloaded", { version: v }); await tick();
    assert.equal(asked.length, 0, String(v)); assert.deepEqual(u.calls, [], String(v));
  }
});
test("no se abren dos diálogos a la vez", async () => {
  const u = fake(); let n = 0; let release; const gate = new Promise((r) => (release = r));
  setupUpdates({ updater: u, ask: async () => { n++; await gate; return 1; }, version: "0.2.0" });
  u.emit("update-available", { version: "0.3.0" }); u.emit("update-available", { version: "0.3.0" }); await tick();
  assert.equal(n, 1); release(); await tick();
});
test("isNewerStable compara numéricamente", () => {
  assert.equal(isNewerStable("0.10.0", "0.9.0"), true); assert.equal(isNewerStable("1.0.0", "0.99.99"), true);
  assert.equal(isNewerStable("0.1.1", "0.1.1"), false); assert.equal(isNewerStable("v0.2.0", "0.1.9"), true); assert.equal(isNewerStable("0.2.0-rc1", "0.1.0"), false);
});
test("una compilación local (0.0.1), una sin empaquetar o con CELYN_NO_UPDATE no buscan actualizaciones", () => {
  assert.equal(LOCAL_BUILD_VERSION, "0.0.1");
  assert.match(disabledReason({ packaged: true, noUpdate: "", version: "0.0.1" }), /Compilación local/);
  assert.match(disabledReason({ packaged: false, noUpdate: "", version: "0.2.0" }), /app instalada/);
  assert.match(disabledReason({ packaged: true, noUpdate: "1", version: "0.2.0" }), /NO_UPDATE/);
  assert.match(disabledReason({ packaged: true, noUpdate: "", version: "raro" }), /no reconocida/);
  assert.equal(disabledReason({ packaged: true, noUpdate: "", version: "0.2.0" }), null);
});
test("main.cjs usa la política y updates.cjs va empaquetado", () => {
  const m = fs.readFileSync(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  assert.match(m, /require\("\.\/updates\.cjs"\)/);
  assert.doesNotMatch(m, /autoDownload\s*=\s*true|autoInstallOnAppQuit\s*=\s*true/);
  assert.ok(JSON.parse(fs.readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")).build.files.includes("updates.cjs"));
});
