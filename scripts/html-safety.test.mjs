// Regresión del triaje de innerHTML (AT-08): escape único, URLs externas y Markdown frente a cargas hostiles.
// Se ejecuta con tsx (importa módulos TypeScript de la interfaz).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { esc, num, safeUrl } from "../packages/app/src/html.ts";
import { renderMarkdown } from "../packages/app/src/markdown.ts";

const src = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../packages/app/src");
const walk = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p, o) : e.name.endsWith(".ts") && o.push(p); } return o; };

test("esc neutraliza texto y atributos con comillas dobles y simples", () => {
  assert.equal(esc(`<img src=x onerror="a()"> & 'b'`), "&lt;img src=x onerror=&quot;a()&quot;&gt; &amp; &#39;b&#39;");
  assert.equal(esc(null), ""); assert.equal(esc(undefined), ""); assert.equal(esc(42), "42");
  const attr = `<div title="${esc('x" onmouseover="alert(1)')}">`;
  assert.equal((attr.match(/"/g) || []).length, 2, "el valor no puede cerrar el atributo");
  assert.equal(`<i title='${esc("x' onfocus='a()")}'>`.match(/'/g).length, 2);
});
test("num devuelve solo números finitos", () => {
  assert.equal(num(5), 5); assert.equal(num("12"), 12); assert.equal(num("<script>"), 0); assert.equal(num(NaN), 0); assert.equal(num(Infinity), 0); assert.equal(num(""), 0); assert.equal(num({}), 0); assert.equal(num(null), 0);
});
test("safeUrl solo admite http(s)", () => {
  for (const u of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>", "file:///etc/passwd", "vbscript:x", "//evil", "", null, undefined, "no es url"]) assert.equal(safeUrl(u), null, String(u));
  assert.equal(safeUrl("https://github.com/a/b"), "https://github.com/a/b");
  assert.equal(safeUrl("http://localhost:7777/x"), "http://localhost:7777/x");
});
test("Markdown: ninguna carga hostil produce etiquetas, atributos de evento ni esquemas peligrosos", () => {
  const payloads = [
    "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "[x](javascript:alert(1))", "[x](JAVASCRIPT:alert(1))",
    '![x](https://a.test/p.png"onerror="alert(1))', '[x](https://a.test/"onmouseover="alert(1))', "`<script>`", "```\n<script>alert(1)</script>\n```",
    "**<b onmouseover=alert(1)>x</b>**", "> <iframe src=javascript:alert(1)>", "- [ ] <svg onload=alert(1)>", "# <u>t</u>", "[x](data:text/html;base64,AAAA)",
  ];
  for (const p of payloads) {
    const out = renderMarkdown(p);
    assert.ok(!/<(script|iframe|svg|u|b)\b/i.test(out), `etiqueta peligrosa en ${JSON.stringify(p)} → ${out}`);
    assert.ok(!/<[^>]*\son\w+\s*=/i.test(out), `atributo de evento en ${JSON.stringify(p)} → ${out}`);
    assert.ok(!/href="\s*(javascript|data|vbscript):/i.test(out), `esquema peligroso en ${JSON.stringify(p)} → ${out}`);
    assert.ok(!/(src|href)="[^"]*"[a-z]/i.test(out.replace(/&quot;/g, "")), `atributo roto en ${JSON.stringify(p)}`);
  }
  assert.match(renderMarkdown("[ok](https://example.com)"), /<a href="https:\/\/example\.com"/);
});
test("guardas de código: una sola función de escape y las URLs externas pasan por openExternal", () => {
  for (const f of walk(src)) {
    const t = fs.readFileSync(f, "utf8"), rel = path.relative(src, f).replace(/\\/g, "/");
    if (rel !== "html.ts") {
      assert.ok(!/^\s*(export )?(const|function) esc\b/m.test(t), `${rel} define su propio esc (usa ./html)`);
      assert.ok(!/window\.open\(\s*[^"'`)\s]/.test(t), `${rel}: window.open con URL dinámica (usa openExternal)`);
    }
  }
});
import { analyze, compareReviewed, analyzeAll } from "./innerhtml-triage.mjs";
test("triaje: una interpolación cruda nueva se detecta; esc()/num()/literales no; la lista revisada está al día", () => {
  const raw = analyze("x.ts", 'import { esc } from "./html.js"; const f = (u: any) => { el.innerHTML = `<b>${u.name}</b>`; };');
  assert.equal(compareReviewed(raw, []).nuevas.length, 1);
  const ok = analyze("x.ts", 'import { esc, num } from "./html.js"; const f = (u: any) => { el.innerHTML = `<b title="${esc(u.name)}">${num(u.n)} ${"lit"}</b>`; };');
  assert.deepEqual(compareReviewed(ok, []).nuevas, []);
  const attr = analyze("x.ts", 'const esc = (s: string) => s.replace(/[&<>]/g, (c) => "&amp;"); const f = (u: any) => { el.innerHTML = `<b title="${esc(u.name)}">x</b>`; };');
  assert.ok(attr.length === 1);
  const reviewed = JSON.parse(fs.readFileSync(new URL("../security/innerhtml-reviewed.json", import.meta.url), "utf8"));
  assert.deepEqual(compareReviewed(analyzeAll(), reviewed).nuevas, []);
  assert.ok(reviewed.every((r) => r.file && r.expr && r.reason && r.reviewed));
});
