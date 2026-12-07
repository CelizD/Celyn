// Genera la app instalable. Uso: npm run dist [-- --dir]   (--dir = carpeta sin instalador, para probar)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.join(root, "desktop");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const sh = process.platform === "win32";
const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: sh });
  if (r.status !== 0) { console.error(`Error: falló: ${cmd} ${args.join(" ")}`); process.exit(r.status ?? 1); }
};

run(npm, ["run", "build"], root);
run(process.execPath, [path.join(root, "scripts/bundle-daemon.mjs")], root);
fs.rmSync(path.join(desktop, "app-dist"), { recursive: true, force: true });
fs.cpSync(path.join(root, "packages/app/dist"), path.join(desktop, "app-dist"), { recursive: true });
run(npm, ["install", "--no-audit", "--no-fund"], desktop);
run(npx, ["electron-builder", "--publish", "never", ...process.argv.slice(2)], desktop);
console.log("\nListo. Salida en desktop/release/");
