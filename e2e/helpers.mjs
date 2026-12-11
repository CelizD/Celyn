import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function startDaemon({ port, token = "", env = {} }) {
  if (!fs.existsSync(path.join(ROOT, "packages/app/dist/index.html"))) throw new Error("Falta compilar la interfaz: npm run build");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-e2e-"));
  const proc = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "packages/daemon/src/index.ts")], {
    cwd: ROOT, stdio: "ignore",
    env: { ...process.env, KERN_HOME: home, KERN_PORT: String(port), KERN_HOST: "127.0.0.1", KERN_TOKEN: token, KERN_VAULT_KEY: crypto.randomBytes(32).toString("base64"), ...env },
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(url + "/api/info", { headers: token ? { authorization: "Bearer " + token } : {} })).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  let stopping;
  return { url, home, stop: () => stopping ??= (async () => {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise(resolve => proc.once("exit", resolve));
      proc.kill(); await exited;
    }
    await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  })() };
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
