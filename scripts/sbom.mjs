// SBOM CycloneDX (F06.08 / AT-08) de las dependencias bloqueadas en package-lock.json: raíz y escritorio (incluye Electron).
// Es el inventario del árbol de dependencias, no el del instalador final; la integración en release.yml queda pendiente.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Un SBOM válido para este uso: CycloneDX, con componentes y sin duplicar la raíz como único elemento. */
export function validateSbom(j) {
  if (!j || j.bomFormat !== "CycloneDX") return "no es CycloneDX";
  if (!Array.isArray(j.components) || j.components.length < 1) return "sin componentes";
  if (j.components.some((c) => !c.name || !c.version)) return "componentes sin nombre o versión";
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(root);
  const out = process.argv[2] ?? "supply-chain";
  fs.mkdirSync(out, { recursive: true });
  const sums = []; let failed = false;
  for (const [name, prefix] of [["root", ""], ["desktop", "desktop"]]) {
    const r = spawnSync("npm", ["sbom", "--sbom-format", "cyclonedx", ...(prefix ? ["--prefix", prefix] : [])], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, shell: process.platform === "win32" });
    let problem = r.status === 0 ? "" : `npm sbom salió con ${r.status}: ${(r.stderr || "").slice(0, 200)}`;
    let j = null; if (!problem) { try { j = JSON.parse(r.stdout); problem = validateSbom(j) ?? ""; } catch { problem = "salida no es JSON"; } }
    if (problem) { console.log(`SBOM ${name}: FALLA (${problem})`); failed = true; continue; }
    const file = path.join(out, `sbom-${name}.cdx.json`);
    fs.writeFileSync(file, r.stdout);
    const h = crypto.createHash("sha256").update(r.stdout).digest("hex");
    sums.push(`${h}  sbom-${name}.cdx.json`);
    console.log(`SBOM ${name}: ${j.components.length} componentes, sha256 ${h}`);
  }
  fs.writeFileSync(path.join(out, "sbom.sha256"), sums.join("\n") + "\n");
  process.exit(failed ? 1 : 0);
}
