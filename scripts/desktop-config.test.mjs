// El destino de actualizaciones del escritorio debe apuntar a este repositorio (no al nombre anterior) y no admitir descargas inseguras.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const pkg = JSON.parse(fs.readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8"));
test("build.publish apunta a CelizD/Celyn por GitHub", () => {
  const pubs = [].concat(pkg.build.publish);
  assert.equal(pubs.length, 1);
  assert.equal(pubs[0].provider, "github");
  assert.equal(pubs[0].owner, "CelizD");
  assert.equal(pubs[0].repo, "Celyn");
  assert.doesNotMatch(JSON.stringify(pkg), /Kern/);
});
test("el repositorio declarado coincide con el de publicación", () => {
  assert.match(pkg.repository.url, /github\.com\/CelizD\/Celyn$/);
});
test("main.cjs no desactiva la validación de actualizaciones", () => {
  const m = fs.readFileSync(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  assert.doesNotMatch(m, /allowDowngrade\s*=\s*true|allowPrerelease\s*=\s*true|forceDevUpdateConfig/);
});
test("la web y la configuración no apuntan al repositorio con el nombre antiguo (BRAND-001)", () => {
  for (const f of ["../site/config.js", "../site/index.html", "../site/descargar.html", "../site/README.md"]) {
    assert.doesNotMatch(fs.readFileSync(new URL(f, import.meta.url), "utf8"), /CelizD\/Kern/, f);
  }
  assert.match(fs.readFileSync(new URL("../site/config.js", import.meta.url), "utf8"), /version: "0\.1\.1"/);
});
