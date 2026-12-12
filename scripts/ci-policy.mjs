// Guarda de política de CI (F06.09 / AT-09): impide que se reintroduzcan tolerancias a fallos o que la publicación
// deje de depender del CI. Comprobación textual de los workflows (sin analizador YAML); ver docs/technical/26.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Divide un workflow en trabajos: { nombre: texto } leyendo las claves de segundo nivel bajo `jobs:`. */
export function splitJobs(text) {
  const lines = text.split("\n"); const jobs = {}; let inJobs = false, cur = null;
  for (const l of lines) {
    if (/^jobs:\s*$/.test(l)) { inJobs = true; continue; }
    if (inJobs && /^\S/.test(l) && l.trim() && !l.startsWith("#")) inJobs = false;
    if (!inJobs) continue;
    const m = /^  ([A-Za-z_][\w-]*):\s*$/.exec(l);
    if (m) { cur = m[1]; jobs[cur] = ""; } else if (cur) jobs[cur] += l + "\n";
  }
  return jobs;
}
const noComments = (t) => t.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");

/** Devuelve la lista de incumplimientos (vacía = cumple). */
export function checkPolicy({ ci, release }) {
  const bad = [];
  const ciC = noComments(ci), relC = noComments(release);
  // R1/R2: ninguna tolerancia a fallos en ningún workflow
  for (const [name, t] of [["ci.yml", ciC], ["release.yml", relC]]) {
    if (/continue-on-error:\s*(?!false\b)\S+/.test(t)) bad.push(`${name}: continue-on-error distinto de false`);
    if (/\|\|\s*(true|:|exit 0)\b/.test(t)) bad.push(`${name}: un comando ignora su código de salida (|| true / || : / || exit 0)`);
    if (/^\s*set \+e\b/m.test(t)) bad.push(`${name}: set +e desactiva la salida ante error`);
  }
  // R3: trabajos y plataformas obligatorios en el CI
  const jobs = splitJobs(ciC);
  for (const j of ["check", "portable", "supply-chain"]) if (!(j in jobs)) bad.push(`ci.yml: falta el trabajo ${j}`);
  if (jobs.portable !== undefined) {
    for (const os of ["windows-latest", "macos-latest"]) if (!jobs.portable.includes(os)) bad.push(`ci.yml: portable no incluye ${os}`);
    if (!/e2e:desktop/.test(jobs.portable)) bad.push("ci.yml: portable no ejecuta la prueba de escritorio (e2e:desktop)");
  }
  if (jobs.check !== undefined && !/e2e:desktop/.test(jobs.check)) bad.push("ci.yml: check no ejecuta la prueba de escritorio en Linux (e2e:desktop)");
  // R4: el CI es invocable y la publicación depende de él
  if (!/^\s{2}workflow_call:/m.test(ciC)) bad.push("ci.yml: falta workflow_call");
  const rj = splitJobs(relC);
  if (!rj.ci || !/uses:\s*\.\/\.github\/workflows\/ci\.yml\s*$/m.test(rj.ci)) bad.push("release.yml: falta el trabajo ci que invoca ./.github/workflows/ci.yml");
  if (rj.build === undefined) bad.push("release.yml: falta el trabajo build");
  else if (!/^\s{4}needs:\s*(?:ci\s*$|\[[^\]]*\bci\b[^\]]*\])/m.test(rj.build)) bad.push("release.yml: build no depende de ci (needs: ci)");
  // R5: mínimo privilegio
  if (!/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(ciC)) bad.push("ci.yml: falta permissions: contents: read en el nivel superior");
  if (/:\s*write\b/.test(ciC)) bad.push("ci.yml: no debe conceder permisos de escritura");
  if (!/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(relC)) bad.push("release.yml: falta permissions: contents: read en el nivel superior");
  const top = relC.split(/^jobs:/m)[0];
  if (/:\s*write\b/.test(top)) bad.push("release.yml: la escritura debe concederse solo al trabajo que publica, no a todo el flujo");
  if (rj.ci && /:\s*write\b/.test(rj.ci)) bad.push("release.yml: el trabajo ci no debe tener permisos de escritura");
  if (rj.build !== undefined && /:\s*write\b/.test(rj.build)) bad.push("release.yml: build no debe tener permisos de escritura (solo publish)");
  if (rj.publish === undefined) bad.push("release.yml: falta el trabajo publish (manifiesto, atestación y adjuntado)");
  else {
    if (!/^\s{4}needs:\s*(?:build\s*$|\[[^\]]*\bbuild\b[^\]]*\])/m.test(rj.publish)) bad.push("release.yml: publish no depende de build (needs: build)");
    if (!/contents:\s*write/.test(rj.publish)) bad.push("release.yml: publish necesita contents: write para adjuntar a la release");
    for (const k of ["id-token", "attestations"]) if (!new RegExp(k + ":\\s*write").test(rj.publish)) bad.push(`release.yml: publish necesita ${k}: write para la atestación`);
    if (!/release-integrity\.mjs verify/.test(rj.publish)) bad.push("release.yml: publish no verifica la integridad (release-integrity.mjs verify)");
    if (!/prerelease:\s*\$\{\{\s*contains\(github\.ref_name,\s*'-'\)\s*\}\}/.test(rj.publish)) bad.push("release.yml: publish no marca como prerelease las etiquetas con guion (un candidato sin firmar no debe ser la última release)");
    if (!/actions\/attest@/.test(rj.publish)) bad.push("release.yml: publish no emite la atestación de procedencia");
  }
  // R6: acciones de terceros fijadas por hash de commit (las locales ./ quedan exentas)
  for (const [name, t] of [["ci.yml", ciC], ["release.yml", relC]]) {
    for (const m of t.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)) {
      const ref = m[1];
      if (ref.startsWith("./")) continue;
      if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(ref)) bad.push(`${name}: la acción ${ref} no está fijada por hash de commit (40 hex)`);
    }
  }
  return bad;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (n) => fs.readFileSync(path.join(root, ".github/workflows", n), "utf8");
  const bad = checkPolicy({ ci: read("ci.yml"), release: read("release.yml") });
  if (bad.length) { console.log("Política de CI: INCUMPLE"); for (const b of bad) console.log(" - " + b); process.exit(1); }
  console.log("Política de CI: cumple (sin tolerancia a fallos; publicación bloqueada por el CI; permisos mínimos)");
}
