#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BASE = process.env.KERN_URL ?? `http://127.0.0.1:${process.env.KERN_PORT ?? 7777}`;
const [cmd, ...rest] = process.argv.slice(2);

const opts = {};
const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith("--")) opts[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true;
  else pos.push(rest[i]);
}

async function post(p, body) {
  try {
    const r = await fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) { console.error("error:", j.error); process.exit(1); }
    return j;
  } catch {
    console.error(`No se pudo conectar con el daemon en ${BASE}. Ejecuta: kern up`);
    process.exit(1);
  }
}
const command = (body) => post("/api/command", body).then((j) => { if (!j.clients) console.error("(aviso: no hay ninguna interfaz abierta)"); });

const help = `kern — CLI de Kern
  kern up                                  arranca daemon + interfaz
  kern new <tipo> [--cwd dir] [--path f]   tipos: terminal notes editor git http sql docker browser
  kern layout <nombre>                     carga un layout guardado
  kern layout apply <archivo.yaml|json>    crea y carga un layout desde código
  kern open [--layout nombre] [--project dir]
  kern hooks                               muestra la ruta del archivo de hooks`;

switch (cmd) {
  case "up": {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "dev"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
    break;
  }
  case "new": {
    const type = pos[0];
    if (!type) { console.error(help); process.exit(1); }
    const props = {};
    if (opts.cwd) props.cwd = path.resolve(String(opts.cwd));
    if (opts.path) props.path = path.resolve(String(opts.path));
    await command({ action: "new", panel: type, props });
    break;
  }
  case "layout": {
    if (pos[0] === "apply") {
      const f = pos[1];
      if (!f) { console.error("falta el archivo"); process.exit(1); }
      const text = fs.readFileSync(f, "utf8");
      const j = await post("/api/layout-code", { text, format: f.endsWith(".json") ? "json" : "yaml", name: opts.name ?? path.basename(f).replace(/\.[^.]+$/, ""), apply: true });
      console.log(`layout "${j.name}" aplicado (${j.panels} paneles)`);
    } else if (pos[0]) await command({ action: "layout", name: pos[0] });
    else { console.error(help); process.exit(1); }
    break;
  }
  case "open": {
    if (opts.layout) await command({ action: "layout", name: String(opts.layout) });
    if (opts.project) await command({ action: "new", panel: "terminal", props: { cwd: path.resolve(String(opts.project)) } });
    break;
  }
  case "hooks": {
    const r = await (await fetch(BASE + "/api/hooks")).json();
    console.log(r.file);
    break;
  }
  default:
    console.log(help);
}
