const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("kernDesktop", {
  isDesktop: true,
  checkUpdates: () => ipcRenderer.invoke("kern:check-updates"),
  onQuickCapture: (cb) => ipcRenderer.on("kern:quick-capture", () => cb()),
});
