// Pruebas de la verificación de integridad de la release (AT-10): válido aceptado, alterado/incompleto/incoherente rechazado.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeManifest, verifyDir, safeName } from "./release-integrity.mjs";

const COMMIT = "a".repeat(40);
function release() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "celyn-rel-"));
  fs.writeFileSync(path.join(d, "Celyn-Setup-0.2.0.exe"), "instalador windows");
  fs.writeFileSync(path.join(d, "Celyn-0.2.0.AppImage"), "instalador linux");
  fs.writeFileSync(path.join(d, "latest.yml"), "version: 0.2.0\n");
  makeManifest(d, { version: "0.2.0", commit: COMMIT });
  return d;
}
const bad = (r, re) => { assert.equal(r.ok, false); assert.ok(r.problems.some((p) => re.test(p)), `esperado /${re.source}/ en ${JSON.stringify(r.problems)}`); };

test("una release íntegra se acepta, también con la versión y el commit esperados", () => {
  const d = release();
  assert.deepEqual(verifyDir(d), { ok: true, problems: [] });
  assert.equal(verifyDir(d, { version: "0.2.0", commit: COMMIT }).ok, true);
  assert.match(fs.readFileSync(path.join(d, "SHA256SUMS"), "utf8"), /^[0-9a-f]{64}  Celyn-0\.2\.0\.AppImage\n/m);
});
test("un instalador alterado (mismo tamaño o distinto) se rechaza", () => {
  let d = release(); fs.writeFileSync(path.join(d, "Celyn-Setup-0.2.0.exe"), "instalador windowz"); bad(verifyDir(d), /hash SHA-256 no coincide/);
  d = release(); fs.appendFileSync(path.join(d, "Celyn-0.2.0.AppImage"), "!"); const r = verifyDir(d); bad(r, /tamaño/); bad(r, /hash SHA-256/);
});
test("un archivo ausente o no listado se rechaza", () => {
  let d = release(); fs.rmSync(path.join(d, "latest.yml")); bad(verifyDir(d), /falta "latest\.yml"/);
  d = release(); fs.writeFileSync(path.join(d, "Celyn-0.2.0.dmg"), "colado"); bad(verifyDir(d), /no está en SHA256SUMS|pero no en SHA256SUMS/);
});
test("manifiesto y SHA256SUMS incoherentes, ausentes o manipulados se rechazan", () => {
  let d = release(); fs.rmSync(path.join(d, "SHA256SUMS")); bad(verifyDir(d), /falta SHA256SUMS/);
  d = release(); fs.rmSync(path.join(d, "release-manifest.json")); bad(verifyDir(d), /falta release-manifest/);
  d = release(); fs.writeFileSync(path.join(d, "release-manifest.json"), "{no es json"); bad(verifyDir(d), /no es JSON/);
  // se cambia un hash en ambos archivos para que cuadren entre sí con un instalador sustituido: aun así el archivo real no coincide
  d = release(); const s = fs.readFileSync(path.join(d, "SHA256SUMS"), "utf8"); fs.writeFileSync(path.join(d, "SHA256SUMS"), s.replace(/^[0-9a-f]/, (c) => (c === "0" ? "1" : "0")));
  const r = verifyDir(d); bad(r, /discrepan/); bad(r, /hash SHA-256 no coincide/);
  d = release(); fs.appendFileSync(path.join(d, "SHA256SUMS"), "basura\n"); bad(verifyDir(d), /malformada/);
  d = release(); fs.appendFileSync(path.join(d, "SHA256SUMS"), fs.readFileSync(path.join(d, "SHA256SUMS"), "utf8").split("\n")[0] + "\n"); bad(verifyDir(d), /duplicada/);
});
test("versión o commit distintos de los esperados (otra etiqueta u otro commit) se rechazan", () => {
  const d = release();
  bad(verifyDir(d, { version: "0.3.0" }), /versión del manifiesto/);
  bad(verifyDir(d, { commit: "b".repeat(40) }), /commit del manifiesto/);
});
test("nombres con rutas relativas, absolutas o con barras invertidas no son seguros", () => {
  for (const n of ["../x", "a/../b", "/etc/passwd", "C:/x", "a\\b", "", "a//b", "./a"]) assert.equal(safeName(n), false, n);
  for (const n of ["a.exe", "sub/dir/a.exe", "latest-mac.yml"]) assert.equal(safeName(n), true, n);
  const d = release(); const s = fs.readFileSync(path.join(d, "SHA256SUMS"), "utf8"); fs.writeFileSync(path.join(d, "SHA256SUMS"), s + "0".repeat(64) + "  ../fuera\n");
  bad(verifyDir(d), /nombre no seguro/);
});
test("los enlaces simbólicos y los directorios vacíos de publicación no se aceptan en silencio", () => {
  const d = release(); fs.symlinkSync("/etc/hostname", path.join(d, "enlace.exe")); bad(verifyDir(d), /no es un archivo regular/);
  const v = fs.mkdtempSync(path.join(os.tmpdir(), "celyn-rel-")); assert.throws(() => makeManifest(v, { version: "1", commit: COMMIT }), /no hay archivos/);
  assert.throws(() => { const w = release(); fs.symlinkSync("/etc/hostname", path.join(w, "x.exe")); makeManifest(w, { version: "1", commit: COMMIT }); }, /no regulares/);
});
test("un manifiesto con entradas inválidas o vacío se rechaza", () => {
  let d = release(); const m = JSON.parse(fs.readFileSync(path.join(d, "release-manifest.json"), "utf8")); m.files[0].sha256 = "xyz"; fs.writeFileSync(path.join(d, "release-manifest.json"), JSON.stringify(m)); bad(verifyDir(d), /entrada de manifiesto inválida/);
  d = release(); const m2 = JSON.parse(fs.readFileSync(path.join(d, "release-manifest.json"), "utf8")); m2.commit = "corto"; fs.writeFileSync(path.join(d, "release-manifest.json"), JSON.stringify(m2)); bad(verifyDir(d), /commit inválido/);
  d = release(); fs.writeFileSync(path.join(d, "SHA256SUMS"), ""); bad(verifyDir(d), /vacío/);
});
