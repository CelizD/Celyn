const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("kernDesktop", {
  isDesktop: true,
  lan: { get: () => ipcRenderer.invoke("kern:lan-get"), set: (on) => ipcRenderer.invoke("kern:lan-set", on) },
  checkUpdates: () => ipcRenderer.invoke("kern:check-updates"),
  onQuickCapture: (cb) => { if (typeof cb !== "function") throw new TypeError("callback requerido"); ipcRenderer.on("kern:quick-capture", () => cb()); },
});
