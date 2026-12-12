// Revisión automática de guías contra el código empaquetado (F06.12 / AT-12).
// Comprueba: enlaces y imágenes locales, anclas de Markdown, subcomandos `kern …`, variables KERN_/CELYN_ citadas,
// etiquetas de la paleta citadas con «…» y nombres/versiones obsoletos. NO valida enlaces externos (sin red) ni la redacción.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const GUIDES = ["README.md", "docs/guia.md", "site/index.html", "site/descargar.html", "site/licencia.html", "site/README.md"];

const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (["node_modules", ".git", "dist", "release", "supply-chain"].includes(e.name)) continue; const p = path.join(d, e.name); e.isDirectory() ? walk(p, out) : out.push(p); } return out; };
const slug = (h) => h.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*_~]/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");
// etiquetas que pertenecen al sistema operativo, no a la interfaz de Celyn
const OS_LABELS = new Set(["reducir movimiento", "desarrollador no verificado"]);
const stripCode = (t) => t.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, " "));

export function loadCorpus(root = ROOT) {
  const code = walk(root).filter((f) => /\.(ts|tsx|mjs|cjs|js)$/.test(f) && !/\.test\./.test(f) && !f.includes(`${path.sep}e2e${path.sep}`)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const cliSrc = fs.readFileSync(path.join(root, "packages/daemon/bin/kern.mjs"), "utf8");
  const cliCommands = new Set([...cliSrc.matchAll(/case "([a-z]+)":/g)].map((m) => m[1]));
  const envNames = new Set([...code.matchAll(/(?:envv|E)\("([A-Z_]+)"\)/g)].map((m) => m[1]).concat([...code.matchAll(/(?:KERN|CELYN)_([A-Z_]+)/g)].map((m) => m[1])));
  return { code, cliCommands, envNames };
}

export function checkGuide(file, text, { root = ROOT, code, cliCommands, envNames, ownVersion }) {
  const bad = [];
  const dir = path.dirname(path.join(root, file));
  const isMd = file.endsWith(".md");
  // 1. enlaces locales
  const links = isMd ? [...stripCode(text).matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]) : [...text.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  const headings = (t) => new Set([...stripCode(t).matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1])));
  for (const l of links) {
    if (/^(https?:|mailto:|data:|javascript:)/.test(l)) { if (/CelizD\/Kern\b/.test(l)) bad.push(`${file}: enlace al repositorio con el nombre antiguo (${l})`); continue; }
    const [p, hash] = l.split("#");
    const target = p ? path.resolve(dir, decodeURIComponent(p)) : path.join(root, file);
    if (!fs.existsSync(target)) { bad.push(`${file}: enlace roto → ${l}`); continue; }
    if (hash && target.endsWith(".md") && !headings(fs.readFileSync(target, "utf8")).has(hash)) bad.push(`${file}: ancla inexistente → ${l}`);
  }
  // 2. subcomandos del CLI citados
  const plain = stripCode(text);
  const cmds = [...text.matchAll(/(?:^|[\s`$>])(?:npx )?kern ([a-z]+)\b/gm)].map((m) => m[1]);
  const prose = new Set(["es", "tacha", "se", "de", "no", "y", "en", "a", "el", "la", "con", "para", "usa", "puede", "los", "las", "un", "una", "ya"]);
  for (const c of new Set(cmds)) if (!cliCommands.has(c) && !prose.has(c)) bad.push(`${file}: el CLI no tiene el subcomando «kern ${c}»`);
  // 3. variables de entorno
  for (const m of new Set([...text.matchAll(/\b(?:KERN|CELYN)_([A-Z][A-Z_]+)\b/g)].map((x) => x[1]))) {
    if (!envNames.has(m) && !["PROMPT", "MEMORY", "TEST_PG", "TEST_MYSQL"].includes(m)) bad.push(`${file}: la variable ${m} no existe en el código`);
  }
  // 4. etiquetas de paleta citadas con «…»
  // solo en las guías de uso: la web cita diálogos del sistema operativo («Windows protegió su PC»), que no están en el código
  if (code && ["README.md", "docs/guia.md"].includes(file)) for (const m of new Set([...plain.matchAll(/«([^»]{4,60})»/g)].map((x) => x[1]))) {
    if (OS_LABELS.has(m)) continue;
    const key = m.replace(/…$/, "").trim().split(/[:/]/)[0].trim();
    if (key.length >= 4 && !code.toLowerCase().includes(key.toLowerCase())) bad.push(`${file}: la etiqueta «${m}» no aparece en la interfaz`);
  }
  // 5. marca y versión
  if (/\bKern\b/.test(plain.replace(/`[^`]*`/g, ""))) bad.push(`${file}: usa «Kern» como nombre del producto (ahora es Celyn)`);
  if (ownVersion) for (const v of new Set([...text.matchAll(/(?:Versión|versión)[^0-9\n]{0,40}(\d+\.\d+\.\d+)/g)].map((x) => x[1]))) if (v !== ownVersion) bad.push(`${file}: versión ${v} distinta de la publicada (${ownVersion})`);
  return bad;
}

export function checkAll(root = ROOT) {
  const corp = loadCorpus(root);
  const ownVersion = (fs.readFileSync(path.join(root, "site/config.js"), "utf8").match(/version:\s*"([^"]+)"/) ?? [])[1];
  const bad = [];
  for (const f of GUIDES) if (fs.existsSync(path.join(root, f))) bad.push(...checkGuide(f, fs.readFileSync(path.join(root, f), "utf8"), { root, ...corp, ownVersion }));
  // todos los comandos del CLI deben estar documentados en el README
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  for (const c of corp.cliCommands) if (!new RegExp(`kern ${c}\\b`).test(readme)) bad.push(`README.md: el subcomando «kern ${c}» no está documentado`);
  return bad;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bad = checkAll();
  if (bad.length) { console.log(`Guías: ${bad.length} contradicciones`); for (const b of bad) console.log(" - " + b); process.exit(1); }
  console.log("Guías: sin enlaces rotos, subcomandos, variables, etiquetas ni nombres obsoletos (enlaces externos no comprobados)");
}
