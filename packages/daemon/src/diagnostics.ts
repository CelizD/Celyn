// Problemas (tsc, eslint, cargo, go), tests con resultados, cobertura, TODO/FIXME, auditoría de dependencias y formateo.
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { expand, runCheck } from "./project.js";
import { searchFiles } from "./search.js";

export interface Problem { file: string; line: number; col: number; severity: "error" | "warning"; message: string; source: string }

const sev = (s: string): "error" | "warning" => (/^(warn|warning|info|note)/i.test(s) ? "warning" : "error");

/** Lee la salida de tsc, eslint (-f unix), cargo/rustc (--message-format short), go vet y compiladores estilo gcc */
export function parseProblems(output: string, source: string): Problem[] {
  const out: Problem[] = [];
  for (const raw of output.split("\n")) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
    let m = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+: .*)$/.exec(line); // tsc
    if (m) { out.push({ file: m[1], line: +m[2], col: +m[3], severity: sev(m[4]), message: m[5], source }); continue; }
    m = /^(.+?):(\d+):(\d+): (.*?) \[(Error|Warning)(?:\/([^\]]+))?\]$/.exec(line); // eslint unix
    if (m) { out.push({ file: m[1], line: +m[2], col: +m[3], severity: sev(m[5]), message: m[4] + (m[6] ? ` (${m[6]})` : ""), source }); continue; }
    m = /^(.+?):(\d+):(\d+): (error|warning|note)(?:\[\w+\])?: (.*)$/.exec(line); // gcc / rustc short
    if (m) { out.push({ file: m[1], line: +m[2], col: +m[3], severity: sev(m[4]), message: m[5], source }); continue; }
    m = /^(?:vet: )?(.+?\.go):(\d+):(\d+): (.*)$/.exec(line); // go
    if (m) { out.push({ file: m[1], line: +m[2], col: +m[3], severity: "error", message: m[4], source }); continue; }
    m = /^(.+?\.py):(\d+):(\d+): ([A-Z]+\d+ .*)$/.exec(line); // ruff / flake8
    if (m) out.push({ file: m[1], line: +m[2], col: +m[3], severity: "warning", message: m[4], source });
  }
  return out;
}

/** Lee la salida de `eslint -f json` (ESLint 9 quitó el formato «unix») */
export function parseEslintJson(text: string, root: string): Problem[] | null {
  const i = text.indexOf("["), j = text.lastIndexOf("]");
  if (i < 0 || j < i) return null;
  let d: any;
  try { d = JSON.parse(text.slice(i, j + 1)); } catch { return null; }
  if (!Array.isArray(d)) return null;
  return d.flatMap((f: any) => (f?.messages ?? []).map((m: any): Problem => {
    const rel = path.relative(root, String(f.filePath));
    return { file: rel.startsWith("..") ? String(f.filePath) : rel.split(path.sep).join("/"), line: m.line ?? 1, col: m.column ?? 1, severity: m.severity === 2 ? "error" : "warning", message: String(m.message) + (m.ruleId ? ` (${m.ruleId})` : ""), source: "eslint" };
  }));
}
/** Límite para salidas que hay que interpretar enteras (JSON) */
const PARSE_MAX = 30_000_000;

const exists = (p: string) => fs.access(p).then(() => true, () => false);

export async function detectProblemTools(cwd: string): Promise<{ name: string; command: string }[]> {
  const dir = expand(cwd);
  const tools: { name: string; command: string }[] = [];
  let pkg: any = {};
  try { pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")); } catch {}
  if (await exists(path.join(dir, "tsconfig.json"))) tools.push({ name: "tsc", command: "npx --no-install tsc --noEmit --pretty false" });
  else if (pkg.scripts?.typecheck) tools.push({ name: "tsc", command: "npm run typecheck --silent -- --pretty false" });
  const eslintCfg = ["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts", ".eslintrc", ".eslintrc.js", ".eslintrc.cjs", ".eslintrc.json", ".eslintrc.yml"];
  if (pkg.eslintConfig || (await Promise.all(eslintCfg.map((f) => exists(path.join(dir, f))))).some(Boolean)) tools.push({ name: "eslint", command: "npx --no-install eslint . -f json" });
  if (await exists(path.join(dir, "Cargo.toml"))) tools.push({ name: "cargo", command: "cargo check --message-format short" });
  if (await exists(path.join(dir, "go.mod"))) tools.push({ name: "go vet", command: "go vet ./..." });
  if ((await exists(path.join(dir, "ruff.toml"))) || (await exists(path.join(dir, ".ruff.toml"))) || /^\s*\[tool\.ruff\b/m.test(await fs.readFile(path.join(dir, "pyproject.toml"), "utf8").catch(() => ""))) tools.push({ name: "ruff", command: "ruff check --output-format concise ." });
  return tools;
}

/** Resuelve la ruta de un problema: relativa al proyecto o a un subpaquete (monorepos) */
export async function resolveProblemFile(root: string, file: string): Promise<string> {
  if (path.isAbsolute(file)) return file;
  if (await exists(path.join(root, file))) return path.join(root, file);
  for (const group of ["packages", "apps", "libs", "services"]) {
    let subs: string[] = [];
    try { subs = await fs.readdir(path.join(root, group)); } catch { continue; }
    for (const s of subs) if (await exists(path.join(root, group, s, file))) return path.join(root, group, s, file);
  }
  return path.join(root, file);
}

export async function runProblems(cwd: string, timeoutMs = 180_000) {
  const root = expand(cwd || "~");
  const tools = await detectProblemTools(root);
  if (!tools.length) return { root, tools: [], problems: [] as (Problem & { path: string })[], note: "No encontré tsconfig, ESLint, Cargo ni Go en esta carpeta." };
  const results = await Promise.all(tools.map(async (t) => {
    const r = await runCheck(root, t.command, timeoutMs, PARSE_MAX);
    return { t, r, problems: (t.name === "eslint" && parseEslintJson(r.stdout, root)) || parseProblems(r.output, t.name) };
  }));
  const problems = [];
  for (const { problems: ps } of results) for (const p of ps) problems.push({ ...p, path: await resolveProblemFile(root, p.file) });
  const failedNoOutput = results.filter((x) => x.r.code !== 0 && !x.problems.length).map((x) => `${x.t.name}: ${x.r.timedOut ? "tiempo agotado" : x.r.output.trim().split("\n").slice(-3).join(" | ") || "falló"}`);
  return { root, tools: tools.map((t) => t.name), problems, note: failedNoOutput.join("\n") };
}

// ---------------- Tests ----------------
export interface TestCase { name: string; file?: string; status: "pass" | "fail" | "skip"; ms?: number; error?: string }

export function parseVitestJson(text: string): TestCase[] | null {
  const k = text.search(/\{\s*"num[A-Z]/); // los tests pueden haber escrito llaves antes del informe
  const i = k >= 0 ? k : text.indexOf("{"), j = text.lastIndexOf("}");
  if (i < 0 || j < i) return null;
  let d: any;
  try { d = JSON.parse(text.slice(i, j + 1)); } catch { return null; }
  if (!Array.isArray(d.testResults)) return null;
  const out: TestCase[] = [];
  for (const f of d.testResults) {
    const file = f.name ? path.basename(String(f.name)) : undefined;
    for (const a of f.assertionResults ?? []) {
      out.push({ name: a.fullName || a.title, file, status: a.status === "passed" ? "pass" : a.status === "failed" ? "fail" : "skip", ms: a.duration ?? undefined, error: a.failureMessages?.join("\n").slice(0, 1500) || undefined });
    }
    if (!(f.assertionResults ?? []).length && f.status === "failed") out.push({ name: file ?? "suite", file, status: "fail", error: String(f.message ?? "").slice(0, 1500) });
  }
  return out;
}

/** Salida de texto: ✔/✓ pasa, ✖/✗/×/✕ falla (node --test, vitest, jest) y PASSED/FAILED (pytest -v) */
export function parseTestText(output: string): TestCase[] {
  const out: TestCase[] = [];
  for (const raw of output.split("\n")) {
    const l = raw.replace(/\x1b\[[0-9;]*m/g, "");
    let m = /^\s*([✔✓√])\s+(.*?)(?:\s+\((\d+(?:\.\d+)?)\s*ms\))?\s*$/.exec(l);
    if (m) { out.push({ name: m[2], status: "pass", ms: m[3] ? Math.round(+m[3]) : undefined }); continue; }
    m = /^\s*([✖✗×✕])\s+(.*?)(?:\s+\((\d+(?:\.\d+)?)\s*ms\))?\s*$/.exec(l);
    if (m && !/^\d+ (tests?|failed|passed)/i.test(m[2])) { out.push({ name: m[2], status: "fail", ms: m[3] ? Math.round(+m[3]) : undefined }); continue; }
    m = /^(\S+::\S.*?)\s+(PASSED|FAILED|SKIPPED|ERROR)\b/.exec(l);
    if (!m) {
      const g = /^\s*--- (PASS|FAIL|SKIP): (\S+)(?: \((\d+(?:\.\d+)?)s\))?/.exec(l); // go test -v
      if (g) { out.push({ name: g[2], status: g[1] === "PASS" ? "pass" : g[1] === "SKIP" ? "skip" : "fail", ms: g[3] ? Math.round(+g[3] * 1000) : undefined }); continue; }
      const c = /^test (.+?) \.\.\. (ok|FAILED|ignored)\b/.exec(l); // cargo test
      if (c) out.push({ name: c[1], status: c[2] === "ok" ? "pass" : c[2] === "ignored" ? "skip" : "fail" });
      continue;
    }
    if (m) out.push({ name: m[1], status: m[2] === "PASSED" ? "pass" : m[2] === "SKIPPED" ? "skip" : "fail" });
  }
  return out;
}

export async function detectTestCommand(cwd: string, coverage = false): Promise<{ runner: string; command: string; rerun?: (names: string[]) => string }> {
  const dir = expand(cwd);
  let pkg: any = {};
  try { pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")); } catch {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const pat = (names: string[]) => names.map((n) => n.replace(/[.*+?^${}()|[\]\\"]/g, "\\$&")).join("|");
  const q = (s: string) => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;
  if (deps.vitest) return { runner: "vitest", command: `npx --no-install vitest run --reporter=json${coverage ? " --coverage --coverage.reporter=json-summary" : ""}`, rerun: (n) => `npx --no-install vitest run --reporter=json -t ${q(pat(n))}` };
  if (deps.jest) return { runner: "jest", command: `npx --no-install jest --json${coverage ? " --coverage --coverageReporters=json-summary" : ""}`, rerun: (n) => `npx --no-install jest --json -t ${q(pat(n))}` };
  if ((await exists(path.join(dir, "pytest.ini"))) || (await exists(path.join(dir, "pyproject.toml")))) return { runner: "pytest", command: `python -m pytest -v${coverage ? " --cov --cov-report=json:coverage/coverage-summary.json" : ""}` };
  if (await exists(path.join(dir, "Cargo.toml"))) return { runner: "cargo", command: "cargo test" };
  if (await exists(path.join(dir, "go.mod"))) return { runner: "go", command: "go test ./... -v" };
  if (pkg.scripts?.test) return { runner: "npm", command: "npm test --silent" };
  throw new Error("No sé cómo ejecutar los tests de esta carpeta (busqué vitest, jest, pytest, cargo, go y el script «test»).");
}

export async function readCoverage(cwd: string): Promise<{ lines: number; statements: number; functions: number; branches: number } | null> {
  const dir = expand(cwd);
  for (const f of ["coverage/coverage-summary.json"]) {
    try {
      const d = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
      const t = d.total ?? (d.totals ? { lines: { pct: d.totals.percent_covered }, statements: { pct: d.totals.percent_covered } } : null);
      if (t) return { lines: t.lines?.pct ?? 0, statements: t.statements?.pct ?? 0, functions: t.functions?.pct ?? 0, branches: t.branches?.pct ?? 0 };
    } catch {}
  }
  return null;
}

export async function runTests(cwd: string, opts: { coverage?: boolean; only?: string[]; command?: string } = {}) {
  const root = expand(cwd || "~");
  const det = opts.command ? { runner: "custom", command: opts.command } : await detectTestCommand(root, !!opts.coverage);
  const cmd = opts.only?.length && (det as any).rerun ? (det as any).rerun(opts.only) : det.command;
  const r = await runCheck(root, cmd, 600_000, PARSE_MAX);
  const tests = parseVitestJson(r.stdout) ?? parseVitestJson(r.output) ?? parseTestText(r.output);
  const coverage = opts.coverage ? await readCoverage(root) : null;
  return { root, runner: det.runner, command: cmd, code: r.code, ms: r.ms, timedOut: r.timedOut, tests, coverage, output: tests.length ? "" : r.output.slice(-4000), canRerun: !!(det as any).rerun };
}

// ---------------- TODO / FIXME ----------------
export async function findTodos(cwd: string) {
  const r = await searchFiles(cwd, "\\b(TODO|FIXME|HACK|XXX)\\b[:(]?", { regex: true, caseSensitive: true, max: 1000 });
  const items = r.matches.map((m) => {
    const t = /\b(TODO|FIXME|HACK|XXX)\b(?:\(([^)]*)\))?:?\s*(.*)$/.exec(m.text);
    const rest = (t?.[3] ?? m.text).replace(/(\*\/|-->)\s*$/, "").trim();
    return { ...m, kind: t?.[1] ?? "TODO", text: t?.[2] ? `${rest} (${t[2]})` : rest };
  });
  return { root: r.root, items, truncated: r.truncated };
}

// ---------------- Auditoría de dependencias ----------------
export function parseAudit(json: string) {
  const d = JSON.parse(json);
  if (d.error) throw new Error(String(d.error.summary ?? d.error.code ?? "npm audit falló"));
  const order = ["critical", "high", "moderate", "low", "info"];
  const vulns = Object.values<any>(d.vulnerabilities ?? {}).map((v) => ({
    name: v.name, severity: v.severity as string, direct: !!v.isDirect, range: v.range ?? "", fixAvailable: v.fixAvailable === true || (typeof v.fixAvailable === "object" && !!v.fixAvailable),
    fix: typeof v.fixAvailable === "object" ? `${v.fixAvailable.name}@${v.fixAvailable.version}${v.fixAvailable.isSemVerMajor ? " (cambio mayor)" : ""}` : "",
    via: (v.via ?? []).filter((x: any) => typeof x === "object").map((x: any) => ({ title: x.title, url: x.url })).slice(0, 3),
  })).sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || a.name.localeCompare(b.name));
  return { total: d.metadata?.vulnerabilities ?? {}, vulns };
}

export async function runAudit(cwd: string) {
  const root = expand(cwd || "~");
  if (!(await exists(path.join(root, "package.json")))) throw new Error("Solo se puede auditar un proyecto con package.json");
  const r = await runCheck(root, "npm audit --json", 120_000, PARSE_MAX);
  try { return { root, ...parseAudit(r.stdout.slice(r.stdout.indexOf("{"))) }; }
  catch (e) { throw new Error(r.output.trim().split("\n").slice(-3).join(" ") || (e as Error).message); }
}

// ---------------- Formateo ----------------
/** Formatea un archivo con prettier si el proyecto lo tiene instalado (no instala nada) */
export async function formatFile(file: string): Promise<{ formatted: boolean; content?: string; note?: string }> {
  const abs = expand(file);
  let dir = path.dirname(abs), bin = "";
  for (let i = 0; i < 8; i++) {
    const cand = path.join(dir, "node_modules", ".bin", process.platform === "win32" ? "prettier.cmd" : "prettier");
    if (await exists(cand)) { bin = cand; break; }
    const up = path.dirname(dir); if (up === dir) break; dir = up;
  }
  if (!bin) return { formatted: false, note: "Prettier no está instalado en el proyecto" };
  const out = await new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const win = process.platform === "win32"; // en Windows pasa por cmd: las rutas con espacios necesitan comillas
    const p = spawn(win ? `"${bin}"` : bin, [win ? `"${abs}"` : abs], { cwd: dir, shell: win });
    p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8"); // una letra partida entre trozos acabaría corrupta en el editor
    let o = "", e = "";
    p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (e += d));
    p.on("error", (er) => resolve({ code: 1, out: "", err: String(er.message) }));
    p.on("close", (code) => resolve({ code, out: o, err: e }));
  });
  if (out.code !== 0) return { formatted: false, note: out.err.trim().split("\n")[0] || "Prettier falló" };
  return { formatted: true, content: out.out };
}
