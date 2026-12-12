// Pruebas de la lógica de las puertas de cadena de suministro (AT-08). Se ejecutan con: npm run test:scripts
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, checkExceptions } from "./audit-gate.mjs";
import { scanText, applyAllow } from "./secret-scan.mjs";
import { validateSbom } from "./sbom.mjs";

const rep = (vulns, meta = { total: 1 }) => ({ metadata: { vulnerabilities: meta }, vulnerabilities: vulns });
const adv = { source: 1100001, name: "paquete-x", url: "https://github.com/advisories/GHSA-aaaa-bbbb-cccc", severity: "high" };
const exc = (o = {}) => ({ package: "paquete-x", advisory: "GHSA-aaaa-bbbb-cccc", severity: "high", justification: "no se usa la función afectada", owner: "CelizD", expires: "2027-01-31", ...o });
const TODAY = "2026-12-12";

test("SCA: una vulnerabilidad alta o crítica sin excepción bloquea", () => {
  for (const sev of ["high", "critical"]) {
    const r = evaluate(rep({ "paquete-x": { severity: sev, via: [{ ...adv, severity: sev }] } }), [], TODAY, "raíz");
    assert.equal(r.blocking.length, 1); assert.equal(r.blocking[0].name, "paquete-x");
  }
});
test("SCA: moderadas y bajas no bloquean", () => {
  const r = evaluate(rep({ a: { severity: "moderate", via: [adv] }, b: { severity: "low", via: [adv] } }), [], TODAY);
  assert.equal(r.blocking.length, 0); assert.equal(r.errors.length, 0);
});
test("SCA: una excepción válida y vigente cubre solo ese paquete y esa alerta", () => {
  const v = { "paquete-x": { severity: "high", via: [adv] }, "otro": { severity: "high", via: [{ ...adv, url: "https://github.com/advisories/GHSA-zzzz-zzzz-zzzz" }] } };
  const r = evaluate(rep(v), [exc()], TODAY);
  assert.deepEqual(r.excepted.map((x) => x.name), ["paquete-x"]);
  assert.deepEqual(r.blocking.map((x) => x.name), ["otro"]);
  // misma alerta en otro paquete: no queda cubierta
  assert.equal(evaluate(rep({ "paquete-y": { severity: "high", via: [adv] } }), [exc()], TODAY).blocking.length, 1);
});
test("SCA: una excepción caducada o incompleta NO cubre y se informa", () => {
  const v = { "paquete-x": { severity: "high", via: [adv] } };
  assert.equal(evaluate(rep(v), [exc({ expires: "2026-12-11" })], TODAY).blocking.length, 1);
  assert.equal(evaluate(rep(v), [exc({ justification: " " })], TODAY).blocking.length, 1);
  assert.equal(evaluate(rep(v), [exc({ owner: undefined })], TODAY).blocking.length, 1);
  assert.equal(evaluate(rep(v), [exc({ expires: "mañana" })], TODAY).blocking.length, 1);
  const { valid, problems } = checkExceptions([exc({ expires: "2026-01-01" }), exc()], TODAY);
  assert.equal(valid.length, 1); assert.match(problems[0], /caducó/);
  assert.equal(checkExceptions("no es lista", TODAY).problems.length, 1);
});
test("SCA: falla cerrado ante un informe ausente, con error o malformado", () => {
  for (const bad of [null, {}, { error: { code: "ENOAUDIT", summary: "sin red" } }, { metadata: {}, vulnerabilities: {} }, "texto"]) {
    assert.ok(evaluate(bad, [], TODAY, "raíz").errors.length >= 1);
  }
});
test("SCA: las cadenas que solo heredan de otro paquete no se cuentan dos veces", () => {
  const r = evaluate(rep({ raiz: { severity: "high", via: [adv] }, hereda: { severity: "high", via: ["raiz"] } }), [], TODAY);
  assert.deepEqual(r.blocking.map((x) => x.name), ["raiz"]);
});

test("secretos: detecta los patrones de alta señal sin devolver el valor", () => {
  const casos = {
    "private-key": "-----BEGIN OPENSSH " + "PRIVATE KEY-----",
    "github-token": "t = 'ghp_" + "a".repeat(36) + "'",
    "aws-access-key": "AKIA" + "ABCDEFGHIJKLMNOP",
    "slack-token": "xoxb" + "-1234567890-abcdefghij",
    "gitlab-token": "glpat-" + "x".repeat(20),
    "url-credentials": "postgres://usuario:" + "contrasena-larga@host/db",
  };
  for (const [id, text] of Object.entries(casos)) {
    const hits = scanText(text); assert.ok(hits.some((h) => h.id === id), id); assert.ok(hits.every((h) => !("value" in h)));
  }
});
test("secretos: no marca texto corriente ni URLs sin credenciales ni plantillas", () => {
  for (const t of ["const url = 'https://github.com/CelizD/Celyn'", "postgres://usuario@host/db", "postgres://${user}:${pass}@host", "ssh://git@github.com/x/y.git", "// token: use KERN_TOKEN", "AKIA corto"]) assert.deepEqual(scanText(t), [], t);
});
test("secretos: la lista de permitidos exige archivo, tipo y motivo", () => {
  const f = [{ file: "a.ts", id: "github-token", line: 1 }, { file: "b.ts", id: "github-token", line: 2 }];
  assert.deepEqual(applyAllow(f, [{ file: "a.ts", id: "github-token", reason: "ficticio" }]).map((x) => x.file), ["b.ts"]);
  assert.equal(applyAllow(f, [{ file: "a.ts", id: "github-token", reason: "" }]).length, 2);
  assert.equal(applyAllow(f, [{ file: "a.ts", id: "otro", reason: "x" }]).length, 2);
  assert.equal(applyAllow(f, undefined).length, 2);
});

test("SBOM: solo se acepta CycloneDX con componentes completos", () => {
  assert.equal(validateSbom({ bomFormat: "CycloneDX", components: [{ name: "a", version: "1.0.0" }] }), null);
  for (const bad of [null, {}, { bomFormat: "SPDX" }, { bomFormat: "CycloneDX", components: [] }, { bomFormat: "CycloneDX", components: [{ name: "a" }] }]) assert.ok(validateSbom(bad));
});
