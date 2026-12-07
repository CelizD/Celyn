// Prueba de la app de escritorio (Electron). Necesita pantalla: en Linux sin ella, usar `xvfb-run -a npm run e2e:desktop`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright";
import { ROOT } from "./helpers.mjs";

const require = createRequire(path.join(ROOT, "desktop", "package.json"));
const PORT = 7830;
const up = () => new Promise((resolve) => {
  const r = http.get(`http://127.0.0.1:${PORT}/api/info`, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false)); r.setTimeout(800, () => { r.destroy(); resolve(false); });
});

test("escritorio: arranca el daemon, abre la ventana, el puente existe y al cerrar no queda el daemon", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-desk-"));
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, KERN_PORT: String(PORT), KERN_HOME: home, KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F9" },
  });
  try {
    const page = await app.firstWindow();
    const errors = [], csp = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.waitForFunction(() => window.kern, null, { timeout: 30000 });
    assert.equal(await page.title(), "Kern");
    assert.equal(await page.evaluate(() => window.kernDesktop?.isDesktop), true, "el puente del escritorio existe");
    assert.match(await page.textContent("#greeting"), /Buen|Hola/);
    assert.equal(await up(), true, "el daemon responde");

    // una terminal real dentro de Electron
    await page.evaluate(() => window.kern.newPanel("terminal", { cwd: "~" }, "t"));
    await page.waitForSelector(".xterm");
    await page.click(".xterm");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo escritorio-$((20+22))\n");
    await page.waitForFunction(() => /escritorio-42/.test([...document.querySelectorAll(".xterm-rows")].map((e) => e.innerText).join("\n")), null, { timeout: 15000 });

    // captura rápida: el proceso principal avisa y la interfaz crea una nota
    const before = await page.locator(".panel").count();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("kern:quick-capture"));
    await page.waitForFunction((n) => document.querySelectorAll(".panel").length === n + 1, before, { timeout: 5000 });
    assert.ok(await page.evaluate(() => [...window.kern.panels.values()].some((p) => p.state.type === "notes")), "nota de captura");

    // el editor (Monaco con workers) también carga bajo la CSP de Electron
    await page.evaluate(() => window.kern.newPanel("editor", {}, "e"));
    await page.waitForSelector(".monaco-editor");
    assert.deepEqual(errors, []);
    assert.deepEqual(csp, []);
  } finally {
    await app.close();
  }
  for (let i = 0; i < 30 && (await up()); i++) await new Promise((r) => setTimeout(r, 200));
  assert.equal(await up(), false, "el daemon se apaga al cerrar la app");
});
