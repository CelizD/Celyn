import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** brand "celyn": las variables de configuración se pasan solo como CELYN_* (y se descartan las KERN_* heredadas del entorno). */
export async function startDaemon({ port, token = "", env = {}, brand = "kern", rawEnv = {} }) {
  if (!fs.existsSync(path.join(ROOT, "packages/app/dist/index.html"))) throw new Error("Falta compilar la interfaz: npm run build");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-e2e-"));
  // La copia automática (a los 8 s) escribe en KERN_HOME y competía con el borrado del fixture al cerrar pruebas largas (ENOTEMPTY).
  let full = { ...process.env, KERN_HOME: home, KERN_PORT: String(port), KERN_HOST: "127.0.0.1", KERN_TOKEN: token, KERN_VAULT_KEY: crypto.randomBytes(32).toString("base64"), KERN_NO_BACKUP: "1", ...env };
  if (brand === "celyn") {
    const out = {};
    for (const [k, v] of Object.entries(full)) { out[k.startsWith("KERN_") ? "CELYN_" + k.slice(5) : k] = v; }
    for (const k of Object.keys(out)) if (k.startsWith("KERN_")) delete out[k];
    full = out;
  }
  full = { ...full, ...rawEnv }; // variables tal cual, sin conversión de marca (para probar la prioridad CELYN_ > KERN_)
  const run = () => spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "packages/daemon/src/index.ts")], { cwd: ROOT, stdio: "ignore", env: full });
  let proc = run();
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(url + "/api/info", { headers: token ? { authorization: "Bearer " + token } : {} })).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  // El daemon es el propio proceso (sin envoltorio tsx). stop() espera a que muera antes de borrar KERN_HOME:
  // si no, escrituras tardías (p. ej. auditoría) recreaban archivos durante el borrado y daban ENOTEMPTY.
  const alive = () => proc.exitCode === null && proc.signalCode === null;
  const stop = async () => {
    if (alive()) {
      const done = new Promise((r) => proc.once("exit", r));
      proc.kill();
      await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
      if (alive()) { proc.kill("SIGKILL"); await done; }
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  return { url, home, stop, proc, kill: () => new Promise((r) => { proc.once("exit", r); proc.kill(); }), restart: () => { proc = run(); } };
}

export async function openApp(url) {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const answers = [];
  page.on("dialog", (d) => d.accept(answers.shift() ?? ""));
  // cada prueba trabaja en su propio layout para no contaminarse
  await page.addInitScript(() => { if (window.top !== window) return; if (!sessionStorage.getItem("e2e")) { sessionStorage.setItem("e2e", "1"); localStorage.setItem("kern.layout", "t" + Math.random().toString(36).slice(2, 8)); } });
  await page.goto(url);
  await page.waitForFunction(() => window.kern);
  const act = async (label) => {
    await page.keyboard.press("Control+k");
    await page.fill("#palette-input", label);
    await page.locator("#palette-list li", { hasText: label }).first().click();
    await page.waitForTimeout(350);
  };
  return { browser, page, errors, answers, act, panels: () => page.locator(".panel").count() };
}

export function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kern-repo-"));
  const g = (c) => execSync(c, { cwd: dir, stdio: "ignore" });
  g("git init -q"); g("git config user.email t@t.t"); g("git config user.name t");
  fs.writeFileSync(path.join(dir, "f.txt"), Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join("\n") + "\n");
  g("git add ."); g("git commit -qm init");
  return dir;
}

export const termText = (page) => page.evaluate(() => [...document.querySelectorAll(".xterm-rows")].map((e) => e.innerText).join("\n"));
export const waitTerm = (page, re, timeout = 8000) => page.waitForFunction((src) => new RegExp(src).test([...document.querySelectorAll(".xterm-rows")].map((e) => e.innerText).join("\n")), re.source, { timeout });
