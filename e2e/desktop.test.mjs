// Prueba de la app de escritorio (Electron). Necesita pantalla: en Linux sin ella, usar `xvfb-run -a npm run e2e:desktop`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright";
import { ROOT, tempRepo } from "./helpers.mjs";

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
    assert.equal(await page.title(), "Celyn");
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

test("escritorio: los diálogos propios funcionan (prompt/confirm nativos no existen en Electron) y se puede lanzar un agente", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-desk2-"));
  const repo = tempRepo();
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, KERN_PORT: "7832", KERN_HOME: home, KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F8", KERN_NO_BACKUP: "1" },
  });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.waitForFunction(() => window.kern, null, { timeout: 30000 });
    // sin nuestros diálogos esto no haría nada: prompt() lanza y confirm() devuelve false
    assert.equal(await page.evaluate(() => { try { window.prompt("x"); return "ok"; } catch { return "lanza"; } }), "lanza");
    await page.keyboard.press("Control+k");
    await page.fill("#palette-input", "Lanzar agente…");
    await page.locator("#palette-list li", { hasText: /^Lanzar agente…$/ }).first().click();
    for (const answer of [repo, "libre", "echo hola-agente", "tarea de prueba"]) {
      await page.waitForSelector(".kdlg .kdlg-in", { timeout: 10000 });
      await page.fill(".kdlg .kdlg-in", answer);
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() => [...window.kern.panels.values()].some((p) => p.state.type === "agent") || document.querySelector(".kdlg"), null, { timeout: 15000 });
    assert.equal(await page.locator(".kdlg").count(), 0, "error al lanzar: " + (await page.locator(".kdlg-msg").allInnerTexts()).join(" "));
    const j = await page.evaluate(async () => (await fetch("/api/agents")).json());
    assert.equal(j.agents.length, 1, "el daemon creó el agente");
    assert.equal(j.agents[0].command, "echo hola-agente");
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
});

test("escritorio: el acceso desde el móvil escucha en la red con token y se puede apagar desde la paleta", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-desk3-"));
  const lanFile = path.join(home, "lan.json");
  const token = "token-de-prueba-0123456789";
  fs.writeFileSync(lanFile, JSON.stringify({ on: true, token }));
  const PORT3 = 7834;
  const status = (qs) => new Promise((resolve) => { http.get(`http://127.0.0.1:${PORT3}/api/info${qs}`, (r) => { r.resume(); resolve(r.statusCode); }).on("error", () => resolve(0)); });
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, KERN_PORT: String(PORT3), KERN_HOME: home, KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F6", KERN_NO_BACKUP: "1", KERN_LAN_FILE: lanFile, KERN_NO_RELAUNCH: "1" },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.kern, null, { timeout: 30000 });
    assert.ok([401, 403].includes(await status("")), "sin token no entra nadie");
    assert.equal(await status(`?token=${token}`), 200);
    const lan = await page.evaluate(async () => (await fetch("/api/lan")).json());
    assert.equal(lan.reachable, true); assert.equal(lan.auth, true);
    assert.ok(lan.urls.every((u) => u.includes("token=")), "las URL para el móvil llevan el token");
    // apagarlo desde la paleta
    await page.keyboard.press("Control+k");
    await page.fill("#palette-input", "Acceso desde el móvil");
    await page.locator("#palette-list li", { hasText: "Acceso desde el móvil: desactivar" }).first().click();
    await page.waitForSelector(".kdlg .kdlg-ok");
    await page.click(".kdlg .kdlg-ok");
    for (let i = 0; i < 30 && JSON.parse(fs.readFileSync(lanFile, "utf8")).on; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(JSON.parse(fs.readFileSync(lanFile, "utf8")).on, false);
    assert.equal(JSON.parse(fs.readFileSync(lanFile, "utf8")).token, token, "conserva el token para la próxima vez");
  } finally {
    await app.close().catch(() => {});
  }
});

test("escritorio: la ventana no navega a otra web y solo abre fuera http, https y correo", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-desk-"));
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, KERN_PORT: String(PORT + 1), KERN_HOME: home, KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F8" },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.kern, null, { timeout: 30000 });
    await app.evaluate(({ shell }) => { globalThis.abiertos = []; shell.openExternal = async (u) => { globalThis.abiertos.push(u); }; });
    await page.evaluate(() => { window.open("file:///etc/passwd"); window.open("https://ejemplo.test/a"); location.href = "https://ejemplo.test/b"; });
    await page.waitForTimeout(1000);
    assert.deepEqual(await app.evaluate(() => globalThis.abiertos), ["https://ejemplo.test/a", "https://ejemplo.test/b"]);
    assert.equal(new URL(page.url()).port, String(PORT + 1)); assert.ok(await page.evaluate(() => !!window.kern));
  } finally { await app.close(); }
});
