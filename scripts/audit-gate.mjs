// Puerta SCA (F06.08 / AT-08): falla ante vulnerabilidades altas o críticas sin una excepción válida y vigente.
// Falla cerrado: si npm audit no responde o su salida no es interpretable, el resultado es bloqueante.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BLOCKING = new Set(["high", "critical"]);
const REQUIRED = ["package", "advisory", "severity", "justification", "owner", "expires"];

/** Valida el registro de excepciones. Devuelve { valid: [...], problems: [...] }; una excepción inválida o caducada no cubre nada. */
export function checkExceptions(list, today) {
  const valid = [], problems = [];
  if (!Array.isArray(list)) return { valid, problems: ["audit-exceptions.json debe ser una lista"] };
  list.forEach((e, i) => {
    const miss = REQUIRED.filter((k) => typeof e?.[k] !== "string" || !e[k].trim());
    if (miss.length) return problems.push(`excepción #${i + 1}: faltan campos ${miss.join(", ")}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.expires) || Number.isNaN(Date.parse(e.expires))) return problems.push(`excepción #${i + 1} (${e.package}): fecha de caducidad inválida`);
    if (e.expires < today) return problems.push(`excepción #${i + 1} (${e.package} ${e.advisory}): caducó el ${e.expires}`);
    valid.push(e);
  });
  return { valid, problems };
}

const advisoryIds = (v) => (v.via ?? []).filter((x) => x && typeof x === "object").flatMap((x) => [String(x.source ?? ""), String(x.url ?? ""), String(x.url ?? "").split("/").pop()]).filter(Boolean);

/** Evalúa un informe de `npm audit --json`. Pura y sin E/S para poder probarla. */
export function evaluate(report, exceptions, today, scope = "") {
  const out = { scope, blocking: [], excepted: [], counts: null, errors: [] };
  if (!report || typeof report !== "object" || report.error || !report.metadata?.vulnerabilities || typeof report.vulnerabilities !== "object") {
    out.errors.push(`${scope}: npm audit no devolvió un informe interpretable${report?.error ? " (" + (report.error.summary ?? report.error.code ?? "error") + ")" : ""}`);
    return out;
  }
  out.counts = report.metadata.vulnerabilities;
  const { valid } = checkExceptions(exceptions, today);
  for (const [name, v] of Object.entries(report.vulnerabilities)) {
    if (!BLOCKING.has(v.severity)) continue;
    const ids = advisoryIds(v);
    if (!ids.length) continue; // hereda de otro paquete; el origen se evalúa por su cuenta
    const covered = valid.find((e) => e.package === name && ids.some((id) => id === e.advisory || id.endsWith(e.advisory)));
    (covered ? out.excepted : out.blocking).push({ name, severity: v.severity, advisories: ids.filter((i) => i.startsWith("http")), exception: covered?.justification });
  }
  return out;
}

export function summarize(results, problems) {
  const lines = ["# Puerta SCA (npm audit)", ""];
  for (const r of results) {
    lines.push(`## ${r.scope}`);
    if (r.errors.length) lines.push(...r.errors.map((e) => `- ERROR: ${e}`));
    else lines.push(`- Totales: ${JSON.stringify(r.counts)}`);
    for (const b of r.blocking) lines.push(`- BLOQUEA: ${b.name} (${b.severity}) ${b.advisories.join(" ")}`);
    for (const b of r.excepted) lines.push(`- Con excepción vigente: ${b.name} (${b.severity}): ${b.exception}`);
    lines.push("");
  }
  for (const p of problems) lines.push(`- Registro de excepciones: ${p}`);
  return lines.join("\n");
}

function runAudit(prefix) {
  const args = ["audit", "--json", ...(prefix ? ["--prefix", prefix] : [])];
  const r = spawnSync("npm", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" });
  try { return { json: JSON.parse(r.stdout), raw: r.stdout }; } catch { return { json: null, raw: r.stdout || r.stderr || "" }; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(root);
  const out = process.argv[2] ?? "supply-chain";
  fs.mkdirSync(out, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  let exceptions = []; let readError = "";
  try { exceptions = JSON.parse(fs.readFileSync("security/audit-exceptions.json", "utf8")); } catch (e) { readError = "no se pudo leer security/audit-exceptions.json: " + e.message; }
  const { problems } = checkExceptions(exceptions, today);
  const results = [];
  // Se audita TODO (incluidas devDependencies): Electron y el empaquetado se distribuyen con el instalador.
  for (const [scope, prefix] of [["raíz", ""], ["escritorio", "desktop"]]) {
    const { json, raw } = runAudit(prefix);
    fs.writeFileSync(path.join(out, `audit-${prefix || "root"}.json`), raw);
    results.push(evaluate(json, exceptions, today, scope));
  }
  const text = summarize(results, [...(readError ? [readError] : []), ...problems]);
  fs.writeFileSync(path.join(out, "audit-summary.md"), text + "\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
  const bad = readError || results.some((r) => r.errors.length || r.blocking.length);
  process.exit(bad ? 1 : 0);
}
