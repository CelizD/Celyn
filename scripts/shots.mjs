// Genera las capturas de docs/img (npm run shots). Requiere `npm run build`.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startDaemon, tempRepo, ROOT } from "../e2e/helpers.mjs";

const out = path.join(ROOT, "docs/img");
fs.mkdirSync(out, { recursive: true });
const dir = tempRepo();
fs.writeFileSync(`${dir}/package.json`, JSON.stringify({ name: "mi-app", scripts: { test: "node -e \"console.log('12 pruebas OK')\"", lint: "node -e \"console.log('sin avisos')\"", build: "node -e \"console.log('compilado')\"" } }, null, 2));
fs.mkdirSync(`${dir}/src`);
fs.writeFileSync(`${dir}/src/app.js`, "export function hola(nombre) {\n  return `Hola, ${nombre}`;\n}\n");
fs.writeFileSync(`${dir}/LEEME.md`, "# Mi app\n\nUna **demo** de Celyn.\n\n- [x] terminal\n- [ ] desplegar\n");

const d = await startDaemon({ port: 7899 });
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1, locale: "es-ES" })).newPage();
const shot = (name) => page.screenshot({ path: path.join(out, name + ".png") });
const P = (id, type, x, y, w, h, title, props = {}) => ({ id, type, x, y, w, h, title, props });
const layout = {
  view: { x: 20, y: 70, zoom: 0.8 },
  panels: [
    P("t1", "terminal", 0, 0, 640, 330, "terminal", { cwd: dir }),
    P("f1", "files", 660, 0, 300, 330, "archivos", { root: dir, open: [`${dir}/src`] }),
    P("s1", "status", 980, 0, 420, 330, "estado", { cwd: dir, checks: [{ name: "test", command: "npm test" }, { name: "lint", command: "npm run lint" }, { name: "build", command: "npm run build" }] }),
    P("n1", "notes", 0, 360, 460, 330, "notas", { text: "# Hoy\n\n- [x] revisar PR\n- [ ] **desplegar** la versión\n- [ ] actualizar `LEEME.md`\n", mode: "preview" }),
    P("e1", "editor", 480, 360, 480, 330, "app.js", { path: `${dir}/src/app.js` }),
    P("g1", "git", 980, 360, 420, 330, "git", { cwd: dir }),
  ],
};
await page.addInitScript(() => localStorage.setItem("kern.layout", "demo"));
await page.addInitScript(() => localStorage.setItem("kern.theme", "light"));
await page.goto(d.url);
await page.waitForFunction(() => window.kern);
// 1) bienvenida (layout vacío)
await page.evaluate(() => localStorage.setItem("kern.layout", "vacio"));
await page.reload(); await page.waitForFunction(() => window.kern); await page.waitForTimeout(500);
await shot("inicio");
// 2) espacio de trabajo
await fetch(d.url + "/api/layout/demo", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(layout) });
await page.evaluate(() => localStorage.setItem("kern.layout", "demo"));
await page.reload(); await page.waitForSelector(".xterm"); await page.waitForTimeout(1200);
await page.locator(".xterm").first().click();
await page.keyboard.type("git log --oneline && npm test\n");
await page.waitForTimeout(1500);
await page.locator(".panel .all").click();
await page.waitForFunction(() => document.querySelectorAll(".chk[data-state='ok']").length === 3, null, { timeout: 30000 });
await page.waitForTimeout(500);
await shot("espacio");
// 3) menú lateral
await page.locator("#sidebar summary").first().click(); await page.waitForTimeout(500);
await shot("menu");
await page.locator("#sidebar summary").first().click(); await page.waitForTimeout(300);
// 4) paleta
await page.keyboard.press("Control+k"); await page.keyboard.type("plantilla"); await page.waitForTimeout(500);
await shot("paleta");
await page.keyboard.press("Escape");
// 5) oscuro
await page.evaluate(() => document.documentElement.dataset.theme !== "dark" && window.dispatchEvent(new Event("noop")));
await page.keyboard.press("Control+k"); await page.fill("#palette-input", "Cambiar tema"); await page.locator("#palette-list li").first().click(); await page.waitForTimeout(800);
await shot("oscuro");
await browser.close(); d.stop();
console.log("capturas en", out);
