// Integridad de la publicación (F06.10 / AT-10): genera y verifica el manifiesto de hashes de una release.
//   node scripts/release-integrity.mjs make   <dir> --version V --commit C
//   node scripts/release-integrity.mjs verify <dir> [--version V] [--commit C]
// Verifica integridad (hash, tamaño, archivos ausentes o no listados) y coherencia entre SHA256SUMS y el manifiesto.
// NO prueba autoría: eso lo aporta la atestación de procedencia (actions/attest) y, cuando existan certificados, la firma de código.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const META = ["SHA256SUMS", "release-manifest.json"];
const HEX64 = /^[0-9a-f]{64}$/;

export function hashFile(file) {
  const h = crypto.createHash("sha256"); const fd = fs.openSync(file, "r"); const buf = Buffer.allocUnsafe(1 << 20);
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest("hex");
}
/** Nombre relativo seguro: sin rutas absolutas, sin "..", sin barras invertidas ni segmentos vacíos. */
export const safeName = (n) => typeof n === "string" && n.length > 0 && !n.includes("\\") && !n.startsWith("/") && !/^[A-Za-z]:/.test(n) && n.split("/").every((s) => s && s !== "." && s !== "..");

/** Lista los archivos del directorio (relativos, ordenados). Devuelve también lo que no es archivo regular (enlaces, etc.). */
export function walk(dir) {
  const files = [], irregular = [];
  const rec = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isSymbolicLink()) irregular.push(r);
      else if (e.isDirectory()) rec(r);
      else if (e.isFile()) files.push(r);
      else irregular.push(r);
    }
  };
  rec("");
  return { files: files.sort(), irregular: irregular.sort() };
}

export function makeManifest(dir, { version, commit }) {
  const { files, irregular } = walk(dir);
  if (irregular.length) throw new Error("archivos no regulares en la release: " + irregular.join(", "));
  const list = files.filter((f) => !META.includes(f));
  if (!list.length) throw new Error("no hay archivos que publicar");
  const entries = list.map((name) => ({ name, sha256: hashFile(path.join(dir, name)), size: fs.statSync(path.join(dir, name)).size }));
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), entries.map((e) => `${e.sha256}  ${e.name}\n`).join(""));
  fs.writeFileSync(path.join(dir, "release-manifest.json"), JSON.stringify({ version, commit, files: entries }, null, 2) + "\n");
  return entries;
}

/** Devuelve { ok, problems }. Falla cerrado: cualquier anomalía es un problema. */
export function verifyDir(dir, expect = {}) {
  const problems = [];
  const sumsRaw = (() => { try { return fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8"); } catch { return null; } })();
  const manRaw = (() => { try { return fs.readFileSync(path.join(dir, "release-manifest.json"), "utf8"); } catch { return null; } })();
  if (sumsRaw === null) problems.push("falta SHA256SUMS");
  if (manRaw === null) problems.push("falta release-manifest.json");
  if (sumsRaw === null || manRaw === null) return { ok: false, problems };

  const sums = new Map();
  for (const [i, line] of sumsRaw.split("\n").entries()) {
    if (!line) continue;
    const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!m) { problems.push(`SHA256SUMS línea ${i + 1} malformada`); continue; }
    if (!safeName(m[2])) { problems.push(`SHA256SUMS: nombre no seguro "${m[2]}"`); continue; }
    if (sums.has(m[2])) { problems.push(`SHA256SUMS: entrada duplicada "${m[2]}"`); continue; }
    sums.set(m[2], m[1]);
  }
  let man = null;
  try { man = JSON.parse(manRaw); } catch { problems.push("release-manifest.json no es JSON"); }
  const mfiles = new Map();
  if (man) {
    if (typeof man.version !== "string" || !man.version) problems.push("manifiesto sin versión");
    if (typeof man.commit !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(man.commit)) problems.push("manifiesto con commit inválido");
    if (expect.version !== undefined && man.version !== expect.version) problems.push(`versión del manifiesto (${man.version}) distinta de la esperada (${expect.version})`);
    if (expect.commit !== undefined && man.commit !== expect.commit) problems.push(`commit del manifiesto (${man.commit}) distinto del esperado (${expect.commit})`);
    if (!Array.isArray(man.files) || !man.files.length) problems.push("manifiesto sin archivos");
    else for (const f of man.files) {
      if (!f || !safeName(f.name) || !HEX64.test(f.sha256 ?? "") || !Number.isInteger(f.size) || f.size < 0) { problems.push(`entrada de manifiesto inválida: ${JSON.stringify(f)?.slice(0, 80)}`); continue; }
      if (mfiles.has(f.name)) { problems.push(`manifiesto: entrada duplicada "${f.name}"`); continue; }
      mfiles.set(f.name, f);
    }
  }
  if (!sums.size) problems.push("SHA256SUMS vacío");
  for (const n of sums.keys()) if (!mfiles.has(n)) problems.push(`"${n}" está en SHA256SUMS pero no en el manifiesto`);
  for (const [n, f] of mfiles) {
    if (!sums.has(n)) problems.push(`"${n}" está en el manifiesto pero no en SHA256SUMS`);
    else if (sums.get(n) !== f.sha256) problems.push(`"${n}": SHA256SUMS y manifiesto discrepan`);
  }
  const { files, irregular } = walk(dir);
  for (const r of irregular) problems.push(`"${r}" no es un archivo regular`);
  for (const f of files) if (!META.includes(f) && !sums.has(f)) problems.push(`"${f}" está en la release pero no en SHA256SUMS`);
  for (const [n, h] of sums) {
    const p = path.join(dir, n);
    let st; try { st = fs.lstatSync(p); } catch { problems.push(`falta "${n}"`); continue; }
    if (!st.isFile()) { problems.push(`"${n}" no es un archivo regular`); continue; }
    if (mfiles.has(n) && mfiles.get(n).size !== st.size) problems.push(`"${n}": tamaño ${st.size} distinto del manifiesto (${mfiles.get(n).size})`);
    if (hashFile(p) !== h) problems.push(`"${n}": el hash SHA-256 no coincide (archivo alterado)`);
  }
  return { ok: problems.length === 0, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, dir, ...rest] = process.argv.slice(2);
  const opt = (k) => { const i = rest.indexOf("--" + k); return i >= 0 ? rest[i + 1] : undefined; };
  if (!dir || !["make", "verify"].includes(cmd)) { console.error("uso: release-integrity.mjs make|verify <dir> [--version V] [--commit C]"); process.exit(2); }
  try {
    if (cmd === "make") {
      if (!opt("version") || !opt("commit")) { console.error("make exige --version y --commit"); process.exit(2); }
      const e = makeManifest(dir, { version: opt("version"), commit: opt("commit") });
      console.log(`Manifiesto generado: ${e.length} archivos`); for (const f of e) console.log(`  ${f.sha256}  ${f.name}`);
    } else {
      const r = verifyDir(dir, { version: opt("version"), commit: opt("commit") });
      if (r.ok) console.log("Release íntegra: hashes, tamaños y lista de archivos coinciden con el manifiesto");
      else { console.log("Release NO VÁLIDA:"); for (const p of r.problems) console.log(" - " + p); process.exit(1); }
    }
  } catch (e) { console.error("ERROR: " + e.message); process.exit(1); }
}
