// Escáner de secretos (F06.08 / AT-08) sobre los archivos versionados. Solo patrones de alta señal; no sustituye a un
// escáner con análisis de entropía ni revisa el historial de git. Las coincidencias legítimas se declaran, con motivo,
// en security/secret-scan-allow.json.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PATTERNS = [
  { id: "private-key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  { id: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "slack-token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "stripe-live-key", re: /\b[sr]k_live_[0-9a-zA-Z]{20,}\b/ },
  { id: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { id: "openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/ },
  { id: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: "gitlab-token", re: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { id: "npm-token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { id: "url-credentials", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]+:(?!\/)[^\s:/@"'`$<>{}]{6,}@[^\s"'`/]+/i },
];
const MAX_BYTES = 1024 * 1024;

/** Devuelve las coincidencias de un texto: [{ id, line }]. Nunca incluye el valor encontrado. */
export function scanText(text) {
  const hits = [];
  text.split("\n").forEach((l, i) => { for (const p of PATTERNS) if (p.re.test(l)) hits.push({ id: p.id, line: i + 1 }); });
  return hits;
}
/** Quita las coincidencias declaradas como permitidas (archivo + id + motivo obligatorio). */
export function applyAllow(findings, allow) {
  const ok = (allow ?? []).filter((a) => a && typeof a.file === "string" && typeof a.id === "string" && typeof a.reason === "string" && a.reason.trim());
  return findings.filter((f) => !ok.some((a) => a.file === f.file && a.id === f.id));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(root);
  const ls = spawnSync("git", ["ls-files", "-z"], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
  if (ls.status !== 0) { console.error("git ls-files falló"); process.exit(2); }
  const files = ls.stdout.toString("utf8").split("\0").filter(Boolean);
  const findings = []; let scanned = 0;
  for (const f of files) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    const buf = fs.readFileSync(f);
    if (buf.includes(0)) continue; // binario
    scanned++;
    for (const h of scanText(buf.toString("utf8"))) findings.push({ file: f, ...h });
  }
  let allow = []; try { allow = JSON.parse(fs.readFileSync("security/secret-scan-allow.json", "utf8")); } catch {}
  const bad = applyAllow(findings, allow);
  console.log(`Escaneados ${scanned} archivos versionados; coincidencias: ${findings.length}; sin permitir: ${bad.length}`);
  for (const b of bad) console.log(`BLOQUEA ${b.file}:${b.line} [${b.id}]`);
  process.exit(bad.length ? 1 : 0);
}
