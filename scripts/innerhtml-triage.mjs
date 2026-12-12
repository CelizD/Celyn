// Triaje de asignaciones a innerHTML/insertAdjacentHTML/outerHTML (AT-08 / SEC-xss).
// Analiza el AST (no regex): para cada asignación clasifica cada dato interpolado como
//   esc-texto  : pasa por una función de escape que NO escapa comillas (seguro en texto, NO en atributos)
//   esc-attr   : pasa por una función que escapa también "  (seguro en texto y en atributos con comillas dobles)
//   numerico   : Number(), .length, .toFixed(), Math.*, índices, literales numéricos
//   constante  : literal o identificador de una constante declarada con literal
//   fragmento  : llamada a una función local que construye HTML (hay que revisarla)
//   crudo      : cualquier otra expresión → REVISIÓN MANUAL
// y detecta si la interpolación está dentro de un atributo (…="${x}"). No decide por sí solo: produce la lista a revisar.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === "node_modules" || e.name === "dist") continue; const p = path.join(d, e.name); e.isDirectory() ? walk(p, out) : /\.(ts|cjs|mjs|js)$/.test(e.name) && !/\.test\./.test(e.name) && out.push(p); } return out; };

/** Devuelve las funciones locales cuyo cuerpo escapa " (esc-attr) o solo &<> (esc-texto). */
function escapers(sf) {
  const m = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      const txt = n.initializer.getText(sf);
      if (/\.replace\(\s*\/\[&<>"?'?\]/.test(txt) || /&amp;/.test(txt)) m.set(n.name.text, /&quot;|&#34;/.test(txt) ? "esc-attr" : "esc-texto");
    } else if (ts.isFunctionDeclaration(n) && n.name) {
      const txt = n.getText(sf); if (/&amp;/.test(txt) && /\.replace/.test(txt)) m.set(n.name.text, /&quot;|&#34;/.test(txt) ? "esc-attr" : "esc-texto");
    }
    ts.forEachChild(n, visit);
  };
  visit(sf); return m;
}
function constants(sf) {
  const s = new Set();
  const visit = (n) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isStringLiteralLike(n.initializer) || ts.isNumericLiteral(n.initializer)) && ts.isVariableDeclarationList(n.parent) && (n.parent.flags & ts.NodeFlags.Const)) s.add(n.name.text); ts.forEachChild(n, visit); };
  visit(sf); return s;
}
/** Funciones locales que devuelven HTML: nombre → nodo. Se "inlinean" para clasificar sus parámetros según los argumentos reales. */
function helpers(sf) {
  const m = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) m.set(n.name.text, n.initializer);
    else if (ts.isFunctionDeclaration(n) && n.name && n.body) m.set(n.name.text, n);
    ts.forEachChild(n, visit);
  };
  visit(sf); return m;
}
const returnsOf = (fn) => {
  if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return [fn.body];
  const out = []; const v = (n) => { if (n !== fn && (ts.isFunctionLike(n))) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); ts.forEachChild(n, v); }; ts.forEachChild(fn.body, v); return out;
};
const worse = (a, b) => (rank(a) >= rank(b) ? a : b);
const SAFE_VALUES = new Set(["constante", "numerico", "esc-attr", "esc-texto"]);
const PASS = new Set(["join", "filter", "slice", "reverse", "sort", "concat", "flat", "trim", "toLowerCase", "toUpperCase", "toString"]);

/** const X = { a: 'literal', b: S('literal') } → X[...] solo devuelve literales del propio código. */
function constObjects(sf) {
  const set = new Set();
  const lit = (x) => ts.isStringLiteralLike(x) || ts.isNoSubstitutionTemplateLiteral(x) || ts.isNumericLiteral(x) || (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.arguments.every(lit)) || (ts.isTemplateExpression(x) && false);
  const visit = (n) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isObjectLiteralExpression(n.initializer) && n.initializer.properties.every((p) => ts.isPropertyAssignment(p) && lit(p.initializer))) set.add(n.name.text); ts.forEachChild(n, visit); };
  visit(sf); return set;
}
/** Declaraciones const de nombre único en el archivo (name → inicializador), para seguir variables locales. */
function declsOf(sf) {
  const m = new Map(), dup = new Set();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) { const k = n.name.text; if (m.has(k) || dup.has(k)) { dup.add(k); m.delete(k); } else if (n.initializer && ts.isVariableDeclarationList(n.parent) && (n.parent.flags & ts.NodeFlags.Const)) m.set(k, n.initializer); else dup.add(k); }
    if (ts.isParameter(n) && ts.isIdentifier(n.name)) { dup.add(n.name.text); m.delete(n.name.text); }
    ts.forEachChild(n, visit);
  };
  visit(sf); return m;
}
/** Busca, subiendo por los ámbitos, la declaración const del identificador; null si es parámetro, let o no se encuentra. */
function resolveLocal(id, name) {
  for (let n = id.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n) && n.parameters?.some((p) => ts.isIdentifier(p.name) && p.name.text === name)) return null;
    const stmts = ts.isBlock(n) || ts.isSourceFile(n) ? n.statements : null;
    if (stmts) for (const st of stmts) if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === name) return d.initializer && (st.declarationList.flags & ts.NodeFlags.Const) ? d.initializer : null;
    }
  }
  return null;
}
function classify(e, ctx, depth = 0) {
  const { esc, consts, sf, fns, env } = ctx;
  const t = e.getText(sf);
  if (depth > 6) return "crudo";
  const rec = (x, c = ctx) => classify(x, c, depth + 1);
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) return rec(e.expression);
  if (ts.isNumericLiteral(e)) return "constante";
  if (ts.isStringLiteralLike(e) || ts.isNoSubstitutionTemplateLiteral(e)) return "constante";
  if (ts.isIdentifier(e)) { if (env.has(t)) return env.get(t); if (consts.has(t)) return "constante"; const init = resolveLocal(e, t); if (init) return classify(init, ctx, depth + 1); return "crudo"; }
  if (/^(Number|Math\.\w+|parseInt|parseFloat)\(/.test(t) || /\.length$/.test(t) || /\.toFixed\(\d*\)$/.test(t)) return "numerico";
  if (ts.isCallExpression(e)) {
    const f = e.expression;
    if (ts.isIdentifier(f) && esc.has(f.text)) return esc.get(f.text);
    if (ts.isIdentifier(f) && f.text === "num" && /html\.js/.test(sf.text)) return "numerico";
    if (ts.isIdentifier(f) && fns.has(f.text)) {                       // ayudante local: se evalúa con los argumentos reales
      const { node: fn, c0 } = fns.get(f.text); const nenv = new Map();
      fn.parameters.forEach((p, i) => { if (ts.isIdentifier(p.name)) nenv.set(p.name.text, e.arguments[i] ? rec(e.arguments[i]) : "constante"); });
      let w = "constante"; for (const r of returnsOf(fn)) w = worse(w, classify(r, { ...c0, fns, env: nenv }, depth + 1)); return w;
    }
    if (ts.isPropertyAccessExpression(f)) {
      const name = f.name.text;
      if (name === "map" && e.arguments[0] && (ts.isArrowFunction(e.arguments[0]) || ts.isFunctionExpression(e.arguments[0]))) {
        const cb = e.arguments[0]; const nenv = new Map(env);
        cb.parameters.forEach((p) => { if (ts.isIdentifier(p.name)) nenv.set(p.name.text, "crudo"); else nenv.set("__destructured__", "crudo"); });
        let w = "constante"; for (const r of returnsOf(cb)) w = worse(w, classify(r, { ...ctx, env: nenv }, depth + 1)); return w;
      }
      if (name === "map" && e.arguments[0] && ts.isIdentifier(e.arguments[0]) && fns.has(e.arguments[0].text)) { const { node: fn, c0 } = fns.get(e.arguments[0].text); const nenv = new Map(); fn.parameters.forEach((p) => ts.isIdentifier(p.name) && nenv.set(p.name.text, "crudo")); let w = "constante"; for (const r of returnsOf(fn)) w = worse(w, classify(r, { ...c0, fns, env: nenv }, depth + 1)); return w; }
      if (PASS.has(name)) return rec(f.expression);
      if (name === "toFixed" || name === "indexOf" || name === "getTime") return "numerico";
    }
    return "crudo";
  }
  if (ts.isConditionalExpression(e)) return worse(rec(e.whenTrue), rec(e.whenFalse));
  if (ts.isBinaryExpression(e)) {
    const k = e.operatorToken.kind;
    if (k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.AmpersandAmpersandToken) return worse(rec(e.left), rec(e.right));
    if (k === ts.SyntaxKind.PlusToken) return worse(rec(e.left), rec(e.right));
    if ([ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken, ts.SyntaxKind.PercentToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(k)) return "numerico";
  }
  if (ts.isTemplateExpression(e)) { let w = "constante"; for (const sp of e.templateSpans) w = worse(w, rec(sp.expression)); return w; }
  if (ts.isArrayLiteralExpression(e)) { let w = "constante"; for (const x of e.elements) w = worse(w, rec(x)); return w; }
  if (ts.isElementAccessExpression(e) && ts.isObjectLiteralExpression(e.expression)) { let w = "constante"; for (const p of e.expression.properties) if (ts.isPropertyAssignment(p)) w = worse(w, rec(p.initializer)); return w; }
  if (ts.isPrefixUnaryExpression(e)) return rec(e.operand);
  if (ts.isElementAccessExpression(e) && ts.isIdentifier(e.expression) && ctx.objs.has(e.expression.text)) return "constante";
  return "crudo";
}
const order = ["constante", "numerico", "esc-attr", "esc-texto", "fragmento", "crudo"];
const rank = (c) => order.indexOf(c);

export function analyze(file, text, globalFns = new Map()) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const esc = new Map([...escapers(sf), ...(/from "(\.\.?\/)+html\.js"/.test(text) ? [["esc", "esc-attr"]] : [])]), consts = constants(sf), objs = constObjects(sf), out = [];
  const c0 = { esc, consts, sf, objs, decls: declsOf(sf) };
  const fns = new Map([...globalFns, ...[...helpers(sf)].map(([k, node]) => [k, { node, c0 }])]);
  const ctx = { ...c0, fns, env: new Map() };
  const record = (node, rhs, kind) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    const items = [];
    const walkExpr = (e) => {
      if (ts.isTemplateExpression(e)) {
        let prev = e.head.text;
        for (const sp of e.templateSpans) {
          const inAttr = /=\s*"[^"]*$/.test(prev) || /=\s*'[^']*$/.test(prev) || /=\s*\$/.test(prev) === false && /=[^\s>"']*$/.test(prev) && false;
          items.push({ expr: sp.expression.getText(sf).replace(/\s+/g, " ").slice(0, 80), cls: classify(sp.expression, ctx), attr: inAttr });
          prev = sp.literal.text;
        }
      } else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { walkExpr(e.left); walkExpr(e.right); }
      else if (ts.isParenthesizedExpression(e)) walkExpr(e.expression);
      else if (ts.isConditionalExpression(e)) { walkExpr(e.whenTrue); walkExpr(e.whenFalse); }
      else if (!ts.isStringLiteralLike(e) && !ts.isNoSubstitutionTemplateLiteral(e)) items.push({ expr: e.getText(sf).replace(/\s+/g, " ").slice(0, 80), cls: classify(e, ctx), attr: false });
    };
    walkExpr(rhs);
    const worst = items.reduce((w, i) => { const c = i.attr && i.cls === "esc-texto" ? "esc-texto-en-atributo" : i.cls; return (c === "esc-texto-en-atributo" ? 6 : rank(c)) > (w === "esc-texto-en-atributo" ? 6 : rank(w)) ? c : w; }, "constante");
    out.push({ file, line: line + 1, kind, items, verdict: worst });
  };
  const visit = (n) => {
    if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.EqualsToken || n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) && ts.isPropertyAccessExpression(n.left) && ["innerHTML", "outerHTML"].includes(n.left.name.text)) {
      if (!(ts.isStringLiteralLike(n.right) && (n.right.text === "" || !/\$\{/.test(n.right.text)))) record(n, n.right, n.left.name.text);
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "insertAdjacentHTML" && n.arguments[1]) record(n, n.arguments[1], "insertAdjacentHTML");
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

export function analyzeAll(root = ROOT) {
  const files = [...walk(path.join(root, "packages/app/src")), ...walk(path.join(root, "packages/daemon/src")), path.join(root, "desktop/main.cjs"), path.join(root, "desktop/preload.cjs")].filter(fs.existsSync);
  // ayudantes exportados de otros módulos (icon, withIcon, dot…): se registran por nombre para poder evaluarlos
  const g = new Map();
  for (const f of files) if (f.endsWith("icons.ts")) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
    const c0 = { esc: escapers(sf), consts: constants(sf), sf, objs: constObjects(sf), decls: declsOf(sf) };
    for (const [k, node] of helpers(sf)) if (/^(icon|withIcon|dot)$/.test(k)) g.set(k, { node, c0 });
  }
  return files.flatMap((f) => analyze(path.relative(root, f).replace(/\\/g, "/"), fs.readFileSync(f, "utf8"), g));
}

/** Claves file|expresión de las interpolaciones que el analizador no puede demostrar seguras (sin números de línea). */
export function unresolved(results) {
  const keys = new Set();
  for (const r of results) for (const i of r.items) if (["fragmento", "crudo"].includes(i.cls) || (i.attr && i.cls === "esc-texto")) keys.add(`${r.file}|${i.expr}`);
  return [...keys].sort();
}
/** Devuelve { nuevas, obsoletas } frente a la lista revisada a mano. */
export function compareReviewed(results, reviewed) {
  const have = new Set(reviewed.map((x) => `${x.file}|${x.expr}`)), now = new Set(unresolved(results));
  return { nuevas: [...now].filter((k) => !have.has(k)), obsoletas: [...have].filter((k) => !now.has(k)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = analyzeAll();
  const by = {}; for (const x of r) by[x.verdict] = (by[x.verdict] ?? 0) + 1;
  console.log("Asignaciones HTML dinámicas:", r.length, JSON.stringify(by));
  if (process.argv.includes("--check")) {
    const reviewed = JSON.parse(fs.readFileSync(path.join(ROOT, "security/innerhtml-reviewed.json"), "utf8"));
    const { nuevas, obsoletas } = compareReviewed(r, reviewed);
    for (const k of obsoletas) console.log("  (obsoleta, se puede quitar de la lista) " + k);
    if (nuevas.length) { console.log(`INNERHTML: ${nuevas.length} interpolaciones nuevas sin revisar (usa esc()/num() o revísalas y regístralas en security/innerhtml-reviewed.json):`); for (const k of nuevas) console.log(" - " + k); process.exit(1); }
    console.log(`innerHTML: ${r.length} asignaciones dinámicas; todas las interpolaciones no demostradas por el analizador (${reviewed.length}) están revisadas a mano`);
  }
  if (process.argv.includes("--list")) for (const x of r.filter((y) => !["constante", "numerico", "esc-attr", "esc-texto"].includes(y.verdict))) { console.log(`\n${x.file}:${x.line} [${x.verdict}]`); for (const i of x.items.filter((i) => ["fragmento", "crudo"].includes(i.cls) || i.attr && i.cls === "esc-texto")) console.log(`   ${i.cls}${i.attr ? " (en atributo)" : ""}: ${i.expr}`); }
}
