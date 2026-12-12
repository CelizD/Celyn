// Pruebas de la guarda de política de CI (AT-09): parte de los workflows reales y los muta.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPolicy } from "./ci-policy.mjs";

const wf = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");
const CI = fs.readFileSync(path.join(wf, "ci.yml"), "utf8"), REL = fs.readFileSync(path.join(wf, "release.yml"), "utf8");
const run = (ci = CI, release = REL) => checkPolicy({ ci, release });
const must = (bad, re) => assert.ok(bad.some((b) => re.test(b)), `se esperaba un incumplimiento /${re.source}/ y se obtuvo: ${JSON.stringify(bad)}`);
const swap = (t, from, to) => { assert.ok(t.includes(from), "el texto a mutar no existe: " + from); return t.replace(from, to); };

test("los workflows reales cumplen la política", () => assert.deepEqual(run(), []));

test("tolerancia a fallos: continue-on-error, || true, || exit 0 y set +e se detectan", () => {
  must(run(swap(CI, "      - name: Tipos\n        run: npm run typecheck", "      - name: Tipos\n        continue-on-error: true\n        run: npm run typecheck")), /continue-on-error/);
  must(run(swap(CI, "run: npm test\n", "run: npm test || true\n")), /ignora su código/);
  must(run(swap(CI, "run: npm test\n", "run: npm test || exit 0\n")), /ignora su código/);
  must(run(swap(CI, "run: npm test\n", "run: |\n          set +e\n          npm test\n")), /set \+e/);
  must(run(CI, swap(REL, "  build:\n", "  build:\n    continue-on-error: ${{ matrix.experimental }}\n")), /continue-on-error/);
});
test("continue-on-error: false y los comentarios no son falsos positivos", () => {
  assert.deepEqual(run(swap(CI, "      - name: Tipos\n", "      # nota: nunca continue-on-error: true ni || true\n      - name: Tipos\n        continue-on-error: false\n")), []);
});
test("plataformas y prueba de escritorio obligatorias", () => {
  must(run(swap(CI, "os: [windows-latest, macos-latest]", "os: [macos-latest]")), /windows-latest/);
  must(run(swap(CI, "os: [windows-latest, macos-latest]", "os: [windows-latest]")), /macos-latest/);
  must(run(swap(CI, "          xvfb-run -a npm run e2e:desktop", "          echo omitido")), /check no ejecuta la prueba de escritorio/);
  const i = CI.lastIndexOf("npm run e2e:desktop"); // la del trabajo portable, que es el último del archivo
  assert.ok(i > CI.indexOf("  portable:"));
  must(run(CI.slice(0, i) + "echo omitido" + CI.slice(i + "npm run e2e:desktop".length)), /portable no ejecuta/);
  must(run(CI.replace(/\n  portable:[\s\S]*$/, "\n")), /falta el trabajo portable/);
  must(run(CI.replace(/\n  supply-chain:[\s\S]*?(?=\n  # Windows y macOS)/, "\n")), /falta el trabajo supply-chain/);
});
test("la publicación depende del CI", () => {
  must(run(CI, swap(REL, "    needs: ci\n", "")), /build no depende de ci/);
  must(run(CI, swap(REL, "    uses: ./.github/workflows/ci.yml", "    uses: ./.github/workflows/otro.yml")), /falta el trabajo ci/);
  must(run(CI, REL.replace(/  ci:\n    uses:[^\n]*\n\n/, "")), /falta el trabajo ci/);
  must(run(swap(CI, "  workflow_call:\n", "")), /workflow_call/);
  assert.deepEqual(run(CI, swap(REL, "    needs: ci\n", "    needs: [ci]\n")), []);
});
test("mínimo privilegio", () => {
  must(run(swap(CI, "permissions:\n  contents: read\n", "")), /ci\.yml: falta permissions/);
  must(run(swap(CI, "permissions:\n  contents: read\n", "permissions:\n  contents: write\n")), /escritura/);
  must(run(CI, swap(REL, "permissions:\n  contents: read\n\njobs:", "permissions:\n  contents: write\n\njobs:")), /solo al trabajo que publica|falta permissions/);
  must(run(CI, swap(REL, "    permissions:\n      contents: write\n", "    permissions:\n      contents: read\n")), /necesita contents: write/);
  must(run(CI, swap(REL, "    permissions:\n      contents: read\n    strategy", "    permissions:\n      contents: write\n    strategy")), /build no debe tener permisos de escritura/);
  must(run(CI, swap(REL, "      id-token: write\n", "")), /id-token: write/);
});
test("la publicación verifica integridad, atestigua y depende de build", () => {
  must(run(CI, swap(REL, "    needs: build\n", "")), /publish no depende de build/);
  must(run(CI, swap(REL, "release-integrity.mjs verify release", "echo verify release")), /no verifica la integridad/);
  must(run(CI, swap(REL, "actions/attest@v4", "actions/noop@v4")), /atestación de procedencia/);
  must(run(CI, swap(REL, "prerelease: ${{ contains(github.ref_name, '-') }}", "prerelease: false")), /marca como prerelease/);
  must(run(CI, REL.replace(/\n  publish:[\s\S]*$/, "\n")), /falta el trabajo publish/);
});
