const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("kernDesktop", {
  isDesktop: true,
  onQuickCapture: (cb) => ipcRenderer.on("kern:quick-capture", () => cb()),
});
