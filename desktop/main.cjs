const { app, BrowserWindow, globalShortcut, Menu, shell, nativeTheme } = require("electron");
const { spawn } = require("node:child_process");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_HOME = process.env.KERN_HOME;
const PORT = Number(process.env.KERN_PORT ?? 7777);
const BASE = `http://127.0.0.1:${PORT}`;
const QUICK_KEY = process.env.KERN_QUICK_KEY ?? "CommandOrControl+Alt+Space";

let daemon = null;
let win = null;

const ping = () =>
  new Promise((resolve) => {
    const r = http.get(`${BASE}/api/info`, (res) => { res.resume(); resolve(res.statusCode === 200); });
    r.on("error", () => resolve(false));
    r.setTimeout(800, () => { r.destroy(); resolve(false); });
  });

const PACKAGED = app.isPackaged;
const APP_DIST = PACKAGED ? path.join(process.resourcesPath, "app-dist") : path.join(ROOT, "packages/app/dist");

async function ensureDaemon() {
  if (await ping()) return; // ya hay un daemon corriendo: lo reutilizamos
  const env = { ...process.env, KERN_PORT: String(PORT), KERN_HOST: "127.0.0.1", KERN_APP_DIST: APP_DIST };
  if (PACKAGED) {
    // instalada: el daemon va empaquetado y corre con el propio runtime de Electron (sin necesitar Node)
    daemon = spawn(process.execPath, [path.join(__dirname, "daemon", "index.mjs")], {
      cwd: app.getPath("home"), stdio: "inherit", env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    });
  } else {
    const tsx = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
    daemon = spawn(process.env.KERN_NODE ?? "node", [tsx, path.join(ROOT, "packages/daemon/src/index.ts")], { cwd: ROOT, stdio: "inherit", env });
  }
  daemon.on("exit", (code) => { daemon = null; if (code && win) console.error("[kern] el daemon terminó con código", code); });
  for (let i = 0; i < 60; i++) {
    if (await ping()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("El daemon no arrancó. ¿Está instalado Node y hecho `npm install`?");
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 900, backgroundColor: nativeTheme.shouldUseDarkColors ? "#262624" : "#FAF9F5", title: "Kern", icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), webviewTag: true, contextIsolation: true, sandbox: false },
  });
  Menu.setApplicationMenu(null);
  win.loadURL(BASE);
  // enlaces externos al navegador del sistema
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  win.on("closed", () => (win = null));
}

function quickCapture() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send("kern:quick-capture");
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", quickCapture);
  app.whenReady().then(async () => {
    if (!fs.existsSync(path.join(APP_DIST, "index.html"))) {
      console.error("Falta compilar la interfaz: ejecuta `npm run desktop` desde la raíz (o reinstala Kern).");
      app.quit();
      return;
    }
    try { await ensureDaemon(); } catch (e) { console.error(String(e.message)); app.quit(); return; }
    createWindow();
    if (!globalShortcut.register(QUICK_KEY, quickCapture)) console.warn("[kern] no se pudo registrar el atajo global", QUICK_KEY);
  });
  app.on("will-quit", () => { globalShortcut.unregisterAll(); if (daemon) daemon.kill(); });
  app.on("window-all-closed", () => app.quit());
}
