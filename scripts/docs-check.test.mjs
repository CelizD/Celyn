// AT-12: el verificador de guías detecta cada tipo de contradicción (mutaciones) y las guías reales pasan.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkAll, checkGuide, loadCorpus } from "./docs-check.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const corp = loadCorpus(root);
const run = (file, text, extra = {}) => checkGuide(file, text, { root, ...corp, ownVersion: "0.1.1", ...extra });
const has = (bad, re) => assert.ok(bad.some((b) => re.test(b)), `esperado /${re.source}/ en ${JSON.stringify(bad)}`);

test("las guías reales no tienen contradicciones", () => assert.deepEqual(checkAll(root), []));
test("enlace roto, imagen rota y ancla inexistente", () => {
  has(run("README.md", "[x](docs/no-existe.md)"), /enlace roto/);
  has(run("docs/guia.md", "![x](img/no-existe.png)"), /enlace roto/);
  has(run("README.md", "[x](docs/guia.md#no-existe)"), /ancla inexistente/);
  assert.deepEqual(run("README.md", "[x](docs/guia.md#1-tu-primer-espacio) [y](https://example.com)"), []);
  has(run("site/index.html", '<a href="nada.html">x</a>'), /enlace roto/);
  has(run("site/index.html", '<a href="https://github.com/CelizD/Kern">x</a>'), /nombre antiguo/);
});
test("subcomando de CLI inexistente y variable inexistente", () => {
  has(run("README.md", "```\nkern volar\n```"), /«kern volar»/);
  assert.deepEqual(run("README.md", "```\nkern serve\nnpx kern audit\n```"), []);
  has(run("README.md", "usa `KERN_INVENTADA=1`"), /INVENTADA/);
  assert.deepEqual(run("README.md", "usa `CELYN_TOKEN` y `KERN_PORT`"), []);
});
test("etiqueta de la paleta inexistente, nombre antiguo y versión distinta", () => {
  has(run("docs/guia.md", "Elige «Hacer magia profunda»"), /no aparece en la interfaz/);
  assert.deepEqual(run("docs/guia.md", "Elige «Cambiar tema»"), []);
  has(run("docs/guia.md", "Kern es genial"), /Kern/);
  assert.deepEqual(run("docs/guia.md", "el comando `kern up` y KERN_HOME"), []);
  has(run("site/descargar.html", "Versión <b>0.1.0</b>"), /versión 0\.1\.0/);
});
test("un subcomando del CLI sin documentar en el README se detecta", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "celyn-docs-"));
  fs.mkdirSync(path.join(d, "packages/daemon/bin"), { recursive: true }); fs.mkdirSync(path.join(d, "site"));
  fs.writeFileSync(path.join(d, "packages/daemon/bin/kern.mjs"), 'switch(c){ case "up": break; case "nuevo": break; }');
  fs.writeFileSync(path.join(d, "site/config.js"), 'window.SITE={version:"1.0.0"}');
  fs.writeFileSync(path.join(d, "README.md"), "```\nkern up\n```\n");
  has(checkAll(d), /«kern nuevo» no está documentado/);
});
