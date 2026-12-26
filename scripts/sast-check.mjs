// Puerta SAST (F06.08 / AT-08): ejecuta las reglas locales de security/semgrep-rules.yml.
//  1) Código real: cualquier hallazgo ERROR (o error de configuración/ejecución) bloquea; los WARNING se informan.
//  2) Autoprueba: cada regla debe detectar su caso positivo en security/semgrep-tests; una regla rota no puede dar un falso "limpio".
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const out = process.argv[2] ?? "supply-chain";
fs.mkdirSync(out, { recursive: true });
const rules = path.resolve("security/semgrep-rules.yml");
const ids = [...fs.readFileSync(rules, "utf8").matchAll(/^\s*- id: (\S+)/gm)].map((m) => m[1]);

function semgrep(targets, cwd) {
  const r = spawnSync("semgrep", ["--metrics", "off", "--disable-version-check", "--config", rules, "--json", "--quiet", ...targets], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new Error("no se pudo ejecutar semgrep: " + r.error.message);
  try { return JSON.parse(r.stdout); } catch { throw new Error("semgrep no devolvió JSON (código " + r.status + "): " + (r.stderr || "").slice(0, 500)); }
}
const short = (r) => r.check_id.split(".").pop();
const lines = ["# Puerta SAST (Semgrep, reglas locales)", ""];
let failed = false;

const real = semgrep(["packages/daemon/src", "packages/app/src", "packages/relay", "desktop/main.cjs", "desktop/preload.cjs", "scripts"], root);
fs.writeFileSync(path.join(out, "semgrep-real.json"), JSON.stringify(real, null, 2));
const errs = real.results.filter((r) => r.extra.severity === "ERROR");
const warns = real.results.filter((r) => r.extra.severity === "WARNING");
lines.push(`- Reglas cargadas: ${ids.length}. Errores de ejecución: ${real.errors.length}. Hallazgos ERROR: ${errs.length}. Avisos (WARNING): ${warns.length}.`);
for (const e of real.errors) lines.push(`- ERROR de ejecución: ${String(e.message ?? e.type).slice(0, 200)}`);
for (const r of errs) lines.push(`- BLOQUEA ${r.path}:${r.start.line} [${short(r)}]`);
const byRule = {}; for (const r of warns) byRule[short(r)] = (byRule[short(r)] ?? 0) + 1;
for (const [k, v] of Object.entries(byRule)) lines.push(`- aviso ${k}: ${v}`);
if (real.errors.length || errs.length) failed = true;

const pos = semgrep(["."], path.resolve("security/semgrep-tests"));
const seen = new Set(pos.results.map(short));
const missing = ids.filter((i) => !seen.has(i));
lines.push(`- Autoprueba: ${ids.length - missing.length}/${ids.length} reglas detectan su caso positivo.${pos.errors.length ? ` Errores: ${pos.errors.length}.` : ""}`);
for (const m of missing) lines.push(`- AUTOPRUEBA FALLA: la regla ${m} no detecta su caso positivo`);
if (missing.length || pos.errors.length) failed = true;

const text = lines.join("\n");
fs.writeFileSync(path.join(out, "sast-summary.md"), text + "\n");
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
process.exit(failed ? 1 : 0);
