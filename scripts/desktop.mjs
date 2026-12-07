// Instala Electron solo la primera vez que se usa la app de escritorio y la abre.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../desktop");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const run = (args) => spawnSync(npm, args, { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });

if (!fs.existsSync(path.join(dir, "node_modules", "electron"))) {
  console.log("Instalando Electron (solo la primera vez, ~100 MB)…");
  if (run(["install", "--no-audit", "--no-fund"]).status !== 0) process.exit(1);
}
process.exit(run(["start"]).status ?? 0);
