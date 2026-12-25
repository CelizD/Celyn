const { app, BrowserWindow, globalShortcut, Menu, shell, nativeTheme, dialog, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_HOME = process.env.KERN_HOME;
const PORT = Number(process.env.KERN_PORT ?? 7777);
const BASE = `http://127.0.0.1:${PORT}`;

// Acceso desde otros dispositivos (el móvil): se activa desde la paleta, se guarda aquí y reinicia Celyn.
// Con él activo el daemon escucha en la red, siempre con un token que se genera una vez.
const LAN_FILE = () => process.env.KERN_LAN_FILE ?? path.join(app.getPath("userData"), "lan.json");
function readLan() {
  try { const j = JSON.parse(fs.readFileSync(LAN_FILE(), "utf8")); return j.on && typeof j.token === "string" && j.token.length >= 16 ? { on: true, token: j.token } : { on: false, token: j.token ?? "" }; }
  catch { return { on: false, token: "" }; }
}
function writeLan(on) {
  const cur = readLan();
  const token = cur.token && cur.token.length >= 16 ? cur.token : require("node:crypto").randomBytes(18).toString("base64url");
  fs.mkdirSync(path.dirname(LAN_FILE()), { recursive: true });
  fs.writeFileSync(LAN_FILE(), JSON.stringify({ on, token }), { mode: 0o600 });
}
const tokenQuery = () => { const l = readLan(); return l.on ? `?token=${encodeURIComponent(l.token)}` : ""; };
const QUICK_KEY = process.env.KERN_QUICK_KEY ?? "CommandOrControl+Alt+Space";

let daemon = null;
let win = null;

const ping = () =>
  new Promise((resolve) => {
    const r = http.get(`${BASE}/api/info${tokenQuery()}`, (res) => { res.resume(); resolve(res.statusCode === 200); });
    r.on("error", () => resolve(false));
    r.setTimeout(800, () => { r.destroy(); resolve(false); });
  });

const PACKAGED = app.isPackaged;
const APP_DIST = PACKAGED ? path.join(process.resourcesPath, "app-dist") : path.join(ROOT, "packages/app/dist");

async function ensureDaemon() {
  if (await ping()) return; // ya hay un daemon corriendo: lo reutilizamos
  const lan = readLan();
  const env = { ...process.env, KERN_PORT: String(PORT), KERN_HOST: lan.on ? "0.0.0.0" : "127.0.0.1", KERN_APP_DIST: APP_DIST, ...(lan.on ? { KERN_TOKEN: lan.token } : {}) };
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

/** Abre en el sistema solo webs y correos: otros esquemas (file:, smb:, programas) podrían ejecutar cosas */
function openOutside(url) {
  let p = "";
  try { p = new URL(url).protocol; } catch {}
  if (["http:", "https:", "mailto:"].includes(p)) shell.openExternal(url).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 900, backgroundColor: nativeTheme.shouldUseDarkColors ? "#262624" : "#FAF9F5", title: "Celyn", icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), webviewTag: true, contextIsolation: true, sandbox: false },
  });
  Menu.setApplicationMenu(null);
  win.loadURL(BASE + "/" + tokenQuery()); // con acceso desde el móvil el daemon pide el token (queda en una cookie)
  // enlaces externos al navegador del sistema
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  // la ventana tiene acceso a kernDesktop: nunca debe acabar mostrando otra web
  win.webContents.on("will-navigate", (e, url) => { let same = false; try { same = new URL(url).origin === BASE; } catch {} if (!same) { e.preventDefault(); openOutside(url); } });
  // el navegador interno va sin preload ni Node, aunque alguien lo pida en el HTML
  win.webContents.on("will-attach-webview", (_e, prefs) => { delete prefs.preload; prefs.nodeIntegration = false; prefs.contextIsolation = true; });
  win.on("closed", () => (win = null));
}

// ---- Actualizaciones automáticas (GitHub Releases, gratis). Solo en la app instalada ----
let updater = null;
function setupUpdates() {
  if (!PACKAGED || process.env.KERN_NO_UPDATE) return;
  try { ({ autoUpdater: updater } = require("electron-updater")); } catch (e) { console.warn("[kern] sin actualizaciones:", e.message); return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("error", (e) => console.warn("[kern] actualización:", e && e.message));
  updater.on("update-downloaded", (info) => {
    dialog.showMessageBox(win ?? undefined, {
      type: "info", buttons: ["Reiniciar ahora", "Más tarde"], defaultId: 0, cancelId: 1,
      title: "Actualización lista", message: `Celyn ${info.version} está listo para instalarse.`,
      detail: "Tus terminales y paneles se conservan. También se instalará al cerrar Celyn.",
    }).then((r) => { if (r.response === 0) updater.quitAndInstall(); });
  });
  const check = () => updater.checkForUpdates().catch(() => {});
  setTimeout(check, 10000);
  setInterval(check, 6 * 3600 * 1000);
}
ipcMain.handle("kern:check-updates", async () => {
  if (!updater) return { ok: false, message: PACKAGED ? "Las actualizaciones no están disponibles" : "Solo en la app instalada" };
  try {
    const r = await updater.checkForUpdates();
    const v = r && r.updateInfo && r.updateInfo.version;
    return { ok: true, current: app.getVersion(), latest: v, available: !!v && v !== app.getVersion() };
  } catch (e) { return { ok: false, message: String(e.message || e).split("\n")[0] }; }
});

ipcMain.handle("kern:lan-get", () => ({ on: readLan().on }));
ipcMain.handle("kern:lan-set", (_e, on) => {
  writeLan(!!on);
  if (!process.env.KERN_NO_RELAUNCH) app.relaunch();
  setTimeout(() => app.quit(), 200);
  return { ok: true };
});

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
      console.error("Falta compilar la interfaz: ejecuta `npm run desktop` desde la raíz (o reinstala Celyn).");
      app.quit();
      return;
    }
    try { await ensureDaemon(); } catch (e) { console.error(String(e.message)); app.quit(); return; }
    createWindow();
    setupUpdates();
    if (!globalShortcut.register(QUICK_KEY, quickCapture)) console.warn("[kern] no se pudo registrar el atajo global", QUICK_KEY);
  });
  app.on("will-quit", () => { globalShortcut.unregisterAll(); if (daemon) daemon.kill(); });
  app.on("window-all-closed", () => app.quit());
}
