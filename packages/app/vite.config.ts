import { defineConfig } from "vite";
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:7777",
      "/plugins": "http://127.0.0.1:7777",
      "/ws": {
        target: "ws://127.0.0.1:7777",
        ws: true,
        // el navegador cierra el socket al recargar: no es un error real
        configure: (proxy) => {
          proxy.on("error", () => {});
          proxy.on("proxyReqWs", (_req, _sock, socket) => socket.on("error", () => {}));
        },
      },
    },
  },
  worker: { format: "es" },
  build: { rollupOptions: { input: { main: "index.html", share: "share.html", remote: "remote.html" } } },
});
