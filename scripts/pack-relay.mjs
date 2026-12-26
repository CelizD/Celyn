// Prepara release/relay: el puente en un solo archivo y solo los recursos que usa la página del celular. En el servidor basta con Node.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "packages/app/dist"), out = path.join(root, "release/relay");
if (!fs.existsSync(path.join(dist, "remote.html"))) { console.error("Falta la interfaz compilada: npm run build"); process.exit(1); }
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "app/assets"), { recursive: true });
const seen = new Set(), scan = (t) => { for (const m of t.matchAll(/[\w.-]+-[\w-]{8}\.(?:js|css|woff2|ttf|svg)/g)) if (!seen.has(m[0]) && fs.existsSync(path.join(dist, "assets", m[0]))) { seen.add(m[0]); const f = path.join(dist, "assets", m[0]); fs.copyFileSync(f, path.join(out, "app/assets", m[0])); if (/\.(js|css)$/.test(f)) scan(fs.readFileSync(f, "utf8")); } };
for (const f of ["remote.html", "favicon.svg"]) fs.copyFileSync(path.join(dist, f), path.join(out, "app", f));
scan(fs.readFileSync(path.join(dist, "remote.html"), "utf8"));
await build({
  entryPoints: [path.join(root, "packages/relay/relay.mjs")], outfile: path.join(out, "relay.mjs"), bundle: true, platform: "node", format: "esm", target: "node20",
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }, external: ["bufferutil", "utf-8-validate"], logLevel: "warning",
});
for (const f of ["Caddyfile", "celyn-relay.service", "README.md"]) fs.copyFileSync(path.join(root, "packages/relay", f), path.join(out, f));
console.log(`puente preparado → ${path.relative(root, out)} (${seen.size} recursos)`);
