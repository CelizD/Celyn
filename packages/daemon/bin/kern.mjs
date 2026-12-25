#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Marca compatible (F06.11): CELYN_* tiene prioridad sobre el histórico KERN_*
const E = (n) => process.env["CELYN_" + n] ?? process.env["KERN_" + n];
const both = (o) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => [["KERN_" + k, v], ["CELYN_" + k, v]]));
const BASE = E("URL") ?? `http://127.0.0.1:${E("PORT") ?? 7777}`;
const [cmd, ...rest] = process.argv.slice(2);

const opts = {};
const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith("--")) opts[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true;
  else pos.push(rest[i]);
}

async function api(p, init = {}) {
  let r;
  try {
    r = await fetch(BASE + p, { ...init, headers: { ...init.headers, ...(E("TOKEN") ? { authorization: "Bearer " + E("TOKEN") } : {}) } });
  } catch {
    console.error(`No se pudo conectar con el daemon en ${BASE}. Ejecuta: kern up`);
    process.exit(1);
  }
  if (r.status === 401) { console.error("El daemon pide una clave: define KERN_TOKEN con el mismo valor con que lo arrancaste."); process.exit(1); }
  const j = await r.json().catch(() => ({ error: `respuesta inesperada (${r.status})` }));
  if (!r.ok || j.error) { console.error("error:", j.error ?? r.status); process.exit(1); }
  return j;
}
const post = (p, body) => api(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const command = (body) => post("/api/command", body).then((j) => { if (!j.clients) console.error("(aviso: no hay ninguna interfaz abierta)"); });

const help = `kern — CLI de Celyn
  kern up                                  arranca daemon + interfaz
  kern new <tipo> [--cwd dir] [--path f]   tipos: terminal notes editor git http sql docker browser
  kern layout <nombre>                     carga un layout guardado
  kern layout apply <archivo.yaml|json>    crea y carga un layout desde código
  kern open [--layout nombre] [--project dir]
  kern serve [--port 7777] [--host 127.0.0.1] [--token xxx]   modo headless: sirve la app y exige token
  kern audit [--n 50]                      últimos eventos del registro de auditoría
  kern hooks                               muestra la ruta del archivo de hooks`;

switch (cmd) {
  case "up": {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "dev"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
    break;
  }
  case "serve": {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    const sh = process.platform === "win32";
    if (!fs.existsSync(path.join(root, "packages/app/dist/index.html"))) {
      console.log("Compilando la interfaz (solo la primera vez)…");
      await new Promise((res, rej) => spawn(npm, ["run", "build"], { cwd: root, stdio: "inherit", shell: sh }).on("exit", (c) => (c === 0 ? res() : rej(new Error("build falló")))));
    }
    const { randomBytes } = await import("node:crypto");
    const token = String(opts.token ?? E("TOKEN") ?? randomBytes(16).toString("hex"));
    const port = String(opts.port ?? E("PORT") ?? 7777);
    const host = String(opts.host ?? E("HOST") ?? "127.0.0.1");
    const remote = !["127.0.0.1", "localhost", "::1"].includes(host);
    if (remote && (!E("TLS_CERT") || !E("TLS_KEY") || !E("TLS_HOST"))) {
      console.error("Acceso remoto requiere KERN_TLS_CERT, KERN_TLS_KEY y KERN_TLS_HOST."); process.exit(1);
    }
    const tls = !!E("TLS_CERT") && !!E("TLS_KEY");
    console.log(`Celyn → ${tls ? "https" : "http"}://${E("TLS_HOST") || "localhost"}:${port}/`);
    console.log("Token de administración (privado, no incluir en enlaces remotos): " + token);
    console.log("Para acceso remoto usa una invitación emitida por POST /api/lan autenticado.");
    spawn(npm, ["run", "start", "-w", "@kern/daemon"], { cwd: root, stdio: "inherit", shell: sh, env: { ...process.env, ...both({ TOKEN: token, PORT: port, HOST: host }) } });
    break;
  }
  case "audit": {
    const r = await api("/api/audit?n=" + (Number(opts.n) || 50));
    r.events.forEach((e) => console.log(`${e.t}  ${e.event}  ${e.path ?? e.id ?? ""} ${e.ip ?? ""}`));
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
    const r = await api("/api/hooks");
    console.log(r.file);
    break;
  }
  default:
    console.log(help);
}
