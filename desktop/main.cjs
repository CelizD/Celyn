const { app, BrowserWindow, globalShortcut, Menu, shell, nativeTheme, dialog, ipcMain, session } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
// Marca compatible (F06.11): CELYN_* tiene prioridad sobre el histórico KERN_*
const E = (n) => process.env["CELYN_" + n] ?? process.env["KERN_" + n];
const both = (o) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => [["KERN_" + k, v], ["CELYN_" + k, v]]));
const DEFAULT_HOME = E("HOME");
const PORT = Number(E("PORT") ?? 7777);
const tlsReady = () => !!E("TLS_CERT") && !!E("TLS_KEY") && /^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])$/.test(E("TLS_HOST") ?? "");
const base = () => readLan().on ? `https://${E("TLS_HOST")}:${PORT}` : `http://127.0.0.1:${PORT}`;

// Acceso desde otros dispositivos (el móvil): se activa desde la paleta, se guarda aquí y reinicia Celyn.
// Con él activo el daemon escucha en la red, siempre con un token que se genera una vez.
const LAN_FILE = () => E("LAN_FILE") ?? path.join(app.getPath("userData"), "lan.json");
function readLan() {
  try { const j = JSON.parse(fs.readFileSync(LAN_FILE(), "utf8")); return j.on && typeof j.token === "string" && j.token.length >= 16 ? { on: true, token: j.token } : { on: false, token: j.token ?? "" }; }
  catch { return { on: false, token: "" }; }
}
function writeLan(on) {
  const cur = readLan();
  const token = on ? (cur.on && cur.token.length >= 16 ? cur.token : require("node:crypto").randomBytes(32).toString("base64url")) : "";
  fs.mkdirSync(path.dirname(LAN_FILE()), { recursive: true });
  fs.writeFileSync(LAN_FILE(), JSON.stringify({ on, token }), { mode: 0o600 });
}
let desktopToken = "";
const proofKey = crypto.randomBytes(32).toString("hex");
const authHeaders = () => desktopToken ? { Authorization: `Bearer ${desktopToken}` } : {};
const QUICK_KEY = E("QUICK_KEY") ?? "CommandOrControl+Alt+Space";
const GUEST_PARTITION = "persist:kern-guest-v2";
let daemon = null;
let win = null;

const ping = () => new Promise((resolve) => {
  const nonce = crypto.randomBytes(32).toString("hex");
  const expected = crypto.createHmac("sha256", proofKey).update(nonce).digest("hex");
  const r = (readLan().on ? https : http).get(`${base()}/api/desktop-proof?nonce=${nonce}`, (res) => {
    let data = "";
    res.on("data", c => { data += c; if (data.length > 64) r.destroy(); });
    res.on("end", () => resolve(res.statusCode === 200 && /^[0-9a-f]{64}$/.test(data) && crypto.timingSafeEqual(Buffer.from(data), Buffer.from(expected))));
    res.on("error", () => resolve(false));
  });
  r.on("error", () => resolve(false)); r.setTimeout(800, () => { r.destroy(); resolve(false); });
});

function safeExternal(raw) {
  try { const u = new URL(raw); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password; } catch { return false; }
}
function safeGuest(raw) {
  if (raw === "about:blank") return true;
  if (!safeExternal(raw)) return false;
  const u = new URL(raw);
  return Number(u.port || (u.protocol === "https:" ? 443 : 80)) !== PORT;
}
function trustedPage(raw) {
  try { const u = new URL(raw); return u.origin === new URL(base()).origin && u.pathname === "/" && !u.username && !u.password; } catch { return false; }
}
function requireTrusted(e) {
  if (!win || e.sender !== win.webContents || !e.senderFrame || e.senderFrame !== win.webContents.mainFrame || !trustedPage(e.senderFrame.url)) throw new Error("IPC no autorizado");
}
function restrictSession(ses) {
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}
function configureGuests() {
  const ses = session.fromPartition(GUEST_PARTITION);
  restrictSession(ses);
  ses.webRequest.onBeforeRequest((details, cb) => {
    // Allow non-navigation subresources (including HMR WebSocket), never the daemon port.
    const target = details.resourceType === "mainFrame" || details.resourceType === "subFrame" ? details.url : details.url.replace(/^ws(s?):/, "http$1:");
    cb({ cancel: !safeGuest(target) });
  });
  ses.on("will-download", e => e.preventDefault());
}
const PACKAGED = app.isPackaged;
const APP_DIST = PACKAGED ? path.join(process.resourcesPath, "app-dist") : path.join(ROOT, "packages/app/dist");

async function ensureDaemon() {
  if (readLan().on && !tlsReady()) writeLan(false);
  const lan = readLan();
  desktopToken = lan.on ? lan.token : crypto.randomBytes(32).toString("base64url");
  const env = { ...process.env, ...both({ PORT: String(PORT), HOST: lan.on ? "0.0.0.0" : "127.0.0.1", APP_DIST: APP_DIST, TOKEN: desktopToken, DESKTOP_PROOF: proofKey }) };
  if (!lan.on) { for (const k of ["TLS_CERT", "TLS_KEY", "TLS_HOST"]) { delete env["KERN_" + k]; delete env["CELYN_" + k]; } }
  if (PACKAGED) {
    // instalada: el daemon va empaquetado y corre con el propio runtime de Electron (sin necesitar Node)
    daemon = spawn(process.execPath, [path.join(__dirname, "daemon", "index.mjs")], {
      cwd: app.getPath("home"), stdio: "inherit", env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    });
  } else {
    const tsx = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
    daemon = spawn(E("NODE") ?? "node", [tsx, path.join(ROOT, "packages/daemon/src/index.ts")], { cwd: ROOT, stdio: "inherit", env });
  }
  daemon.on("error", () => { daemon = null; });
  daemon.on("exit", (code) => { daemon = null; if (win) { console.error("[kern] daemon terminó", code); win.destroy(); app.quit(); } });
  for (let i = 0; i < 60; i++) {
    if (!daemon) throw new Error("No se puede iniciar el daemon propio; comprueba si el puerto está ocupado.");
    if (await ping() && daemon) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("El daemon no arrancó. ¿Está instalado Node y hecho `npm install`?");
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 900, backgroundColor: nativeTheme.shouldUseDarkColors ? "#262624" : "#FAF9F5", title: "Celyn", icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), webviewTag: true, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false },
  });
  Menu.setApplicationMenu(null);
  const wc = win.webContents;
  restrictSession(wc.session);
  wc.on("will-navigate", (event, url) => { if (!trustedPage(url)) event.preventDefault(); });
  wc.on("will-redirect", (event, url) => { if (!trustedPage(url)) event.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => { if (safeExternal(url)) shell.openExternal(url).catch(() => {}); return { action: "deny" }; });
  wc.on("will-attach-webview", (event, prefs, params) => {
    if (!trustedPage(wc.getURL()) || !safeGuest(params.src || "about:blank") || params.partition !== GUEST_PARTITION) { event.preventDefault(); return; }
    delete prefs.preload; delete prefs.preloadURL; delete params.preload;
    delete prefs.enableBlinkFeatures; delete prefs.disableBlinkFeatures;
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, experimentalFeatures: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, partition: GUEST_PARTITION });
  });
  wc.on("did-attach-webview", (_event, guest) => {
    guest.setWindowOpenHandler(() => ({ action: "deny" }));
    guest.on("will-navigate", (event, url) => { if (!safeGuest(url)) event.preventDefault(); });
    guest.on("will-redirect", (event, url) => { if (!safeGuest(url)) event.preventDefault(); });
  });
  win.loadURL(base() + "/", { extraHeaders: Object.entries(authHeaders()).map(([k,v]) => `${k}: ${v}\r\n`).join("") });
  win.on("closed", () => (win = null));
}

// ---- Actualizaciones automáticas (GitHub Releases, gratis). Solo en la app instalada ----
let updater = null;
function setupUpdates() {
  if (!PACKAGED || E("NO_UPDATE")) return;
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
ipcMain.handle("kern:check-updates", async (e) => {
  requireTrusted(e);
  if (!updater) return { ok: false, message: PACKAGED ? "Las actualizaciones no están disponibles" : "Solo en la app instalada" };
  try {
    const r = await updater.checkForUpdates();
    const v = r && r.updateInfo && r.updateInfo.version;
    return { ok: true, current: app.getVersion(), latest: v, available: !!v && v !== app.getVersion() };
  } catch (e) { return { ok: false, message: String(e.message || e).split("\n")[0] }; }
});

ipcMain.handle("kern:lan-get", (e) => { requireTrusted(e); return { on: readLan().on }; });
ipcMain.handle("kern:lan-set", (e, on) => {
  requireTrusted(e);
  if (typeof on !== "boolean") throw new Error("Valor LAN inválido");
  if (on && !tlsReady()) return { ok: false, message: "Configura KERN_TLS_CERT, KERN_TLS_KEY y KERN_TLS_HOST antes de activar acceso móvil." };
  writeLan(on);
  if (!E("NO_RELAUNCH")) app.relaunch();
  setTimeout(() => app.quit(), 200);
  return { ok: true };
});

function quickCapture() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (trustedPage(win.webContents.getURL())) win.webContents.send("kern:quick-capture");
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
    configureGuests();
    createWindow();
    setupUpdates();
    if (!globalShortcut.register(QUICK_KEY, quickCapture)) console.warn("[kern] no se pudo registrar el atajo global", QUICK_KEY);
  });
  app.on("will-quit", () => { globalShortcut.unregisterAll(); if (daemon) daemon.kill(); });
  app.on("window-all-closed", () => app.quit());
}
