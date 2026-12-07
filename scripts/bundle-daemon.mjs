// Empaqueta el daemon en un solo archivo ESM (node-pty queda externo: es nativo).
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "desktop/daemon/index.mjs");
fs.rmSync(path.dirname(out), { recursive: true, force: true });
await build({
  entryPoints: [path.join(root, "packages/daemon/src/index.ts")],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["node-pty"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
console.log("daemon empaquetado →", path.relative(root, out), (fs.statSync(out).size / 1024).toFixed(0) + " KB");
