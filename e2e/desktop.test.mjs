// Prueba de la app de escritorio (Electron). Necesita pantalla: en Linux sin ella, usar `xvfb-run -a npm run e2e:desktop`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import http from "node:http";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright";
import { ROOT, tempRepo } from "./helpers.mjs";

const require = createRequire(path.join(ROOT, "desktop", "package.json"));
const PORT = 7830;
const up = () => new Promise((resolve) => {
  const r = http.get(`http://127.0.0.1:${PORT}/favicon.svg`, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false)); r.setTimeout(800, () => { r.destroy(); resolve(false); });
});

test("escritorio: arranca el daemon, abre la ventana, el puente existe y al cerrar no queda el daemon", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-desk-"));
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, KERN_PORT: String(PORT), KERN_HOME: home, KERN_LAN_FILE: path.join(home, "lan.json"), KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F9" },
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
    assert.equal(await page.evaluate(async () => (await fetch("/api/info")).status), 200);
    assert.equal((await fetch(`http://127.0.0.1:${PORT}/api/info`)).status, 401);
    assert.equal(await page.evaluate(async () => { try { await window.kernDesktop.lan.set("true"); return false; } catch { return true; } }), true);
    const prefs = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
    assert.equal(prefs.sandbox, true);
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.contextIsolation, true);

    // Guest page has no privileged bridge or Node and cannot load the daemon port.
    const guestServer = http.createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<title>guest-fixture</title>"); });
    await new Promise(r => guestServer.listen(0, "127.0.0.1", r));
    try {
      const guestUrl = `http://127.0.0.1:${guestServer.address().port}/`;
      await page.evaluate(url => window.kern.newPanel("browser", { url }, "guest"), guestUrl);
      await page.waitForFunction(() => document.querySelector("webview")?.getURL?.().includes("127.0.0.1"), null, { timeout: 15000 });
      const guest = await app.evaluate(async ({ webContents }) => {
        const g = webContents.getAllWebContents().find(w => w.getType() === "webview");
        if (!g) throw Error("guest not found");
        return { bridge: await g.executeJavaScript("typeof window.kernDesktop"), node: await g.executeJavaScript("typeof require"), sandbox: g.getLastWebPreferences().sandbox };
      });
      assert.deepEqual(guest, { bridge: "undefined", node: "undefined", sandbox: true });
      const blocked = await app.evaluate(async ({ webContents }, url) => {
        const g = webContents.getAllWebContents().find(w => w.getType() === "webview");
        try { await g.loadURL(url); return false; } catch { return true; }
      }, `http://127.0.0.1:${PORT}/`);
      assert.equal(blocked, true);
      await page.evaluate(() => window.open("file:///etc/passwd", "_blank"));
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    } finally { guestServer.close(); }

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
    env: { ...process.env, KERN_PORT: "7832", KERN_HOME: home, KERN_LAN_FILE: path.join(home, "lan.json"), KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F8", KERN_NO_BACKUP: "1" },
  });
  const trace = [];
  try {
    const page = await app.firstWindow();
    const errors = [];
    // Diagnóstico de la ventana que se cierra sola (visto una vez en macOS en CI): se guarda lo que escribe el proceso principal
    // (incluido el daemon, que hereda su salida) y quién cerró qué, para incluirlo en el mensaje del fallo.
    app.process().stdout?.on("data", (d) => trace.push("out: " + String(d).trim().slice(0, 300)));
    app.process().stderr?.on("data", (d) => trace.push("err: " + String(d).trim().slice(0, 300)));
    app.on("close", () => trace.push("app: cerrada"));
    page.on("close", () => trace.push("page: cerrada"));
    page.on("crash", () => trace.push("page: CRASH del renderizador"));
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
  } catch (e) {
    if (e instanceof Error) e.message += "\n--- traza del escritorio ---\n" + (trace.join("\n") || "(vacía)");
    throw e;
  } finally {
    await app.close();
  }
});

test("escritorio: configuración LAN antigua sin TLS se desactiva de forma segura", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-desk3-"));
  const lanFile = path.join(home, "lan.json");
  fs.writeFileSync(lanFile, JSON.stringify({ on: true, token: "token-de-prueba-0123456789" }));
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, KERN_PORT: "7834", KERN_HOME: home, KERN_NO_UPDATE: "1", KERN_QUICK_KEY: "CommandOrControl+Alt+F6", KERN_NO_BACKUP: "1", KERN_LAN_FILE: lanFile, KERN_NO_RELAUNCH: "1", KERN_TLS_CERT: "", KERN_TLS_KEY: "", KERN_TLS_HOST: "" },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.kern, null, { timeout: 30000 });
    assert.deepEqual(JSON.parse(fs.readFileSync(lanFile, "utf8")), { on: false, token: "" });
    const lan = await page.evaluate(async () => (await fetch("/api/lan", { method: "POST" })).json());
    assert.equal(lan.reachable, false);
    const refused = await page.evaluate(() => window.kernDesktop.lan.set(true));
    assert.equal(refused.ok, false);
    assert.match(refused.message, /TLS/);
    assert.equal(JSON.parse(fs.readFileSync(lanFile, "utf8")).on, false);
  } finally { await app.close().catch(() => {}); }
});

test("AT-03: daemon impostor no recibe credenciales ni abre ventana", { timeout: 45000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-fake-"));
  const requests = [];
  const fake = http.createServer((req, res) => {
    requests.push({ url: req.url, authorization: req.headers.authorization });
    res.writeHead(200); res.end("fake");
  });
  await new Promise(r => fake.listen(0, "127.0.0.1", r));
  const proc = spawn(require("electron"), [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])], {
    env: { ...process.env, KERN_PORT: String(fake.address().port), KERN_HOME: home, KERN_LAN_FILE: path.join(home, "lan.json"), KERN_NO_UPDATE: "1", KERN_NO_BACKUP: "1" },
    stdio: "ignore",
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { proc.kill(); reject(Error("Electron no rechazó daemon falso")); }, 35000);
      proc.once("exit", () => { clearTimeout(timer); resolve(); });
      proc.once("error", e => { clearTimeout(timer); reject(e); });
    });
    assert.ok(requests.length > 0);
    assert.ok(requests.every(r => r.url.startsWith("/api/desktop-proof?nonce=") && !r.authorization));
  } finally { proc.kill(); await new Promise(r => fake.close(r)); fs.rmSync(home, { recursive: true, force: true }); }
});

test("escritorio con marca Celyn: solo CELYN_* (puerto, home, sin actualizaciones) y ninguna KERN_*", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "celyn-desk-"));
  const PORT2 = 7835;
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("KERN_") && !k.startsWith("CELYN_")) env[k] = v;
  Object.assign(env, { CELYN_PORT: String(PORT2), CELYN_HOME: home, CELYN_LAN_FILE: path.join(home, "lan.json"), CELYN_NO_UPDATE: "1", CELYN_NO_BACKUP: "1", CELYN_QUICK_KEY: "CommandOrControl+Alt+F7" });
  const app = await electron.launch({ executablePath: require("electron"), args: [path.join(ROOT, "desktop"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])], env });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.kern, null, { timeout: 30000 });
    assert.equal(await page.title(), "Celyn");
    assert.equal(await page.evaluate(async () => (await fetch("/api/info")).status), 200, "el daemon responde en CELYN_PORT");
    assert.equal((await fetch(`http://127.0.0.1:${PORT2}/api/info`)).status, 401, "sin credenciales se rechaza");
    assert.ok(fs.readdirSync(home).length > 0, "los datos se escriben en CELYN_HOME");
  } finally { await app.close().catch(() => {}); fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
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
    assert.deepEqual(await app.evaluate(() => globalThis.abiertos), ["https://ejemplo.test/a"]);
    assert.equal(new URL(page.url()).port, String(PORT + 1)); assert.ok(await page.evaluate(() => !!window.kern));
  } finally { await app.close(); }
});
