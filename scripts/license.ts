// Herramienta del VENDEDOR para claves de licencia (se ejecuta en tu equipo, no en la app):
//   npm run license -- init                       crea el par de claves (la privada queda en ~/.kern-license, fuera del repositorio)
//   npm run license -- issue --name "Acme" [--days 365] [--plan pro]   genera una clave para un cliente
//   npm run license -- verify KERN-...            comprueba una clave
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signKey, verifyKey } from "../packages/daemon/src/license.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.env.KERN_LICENSE_DIR ?? path.join(os.homedir(), ".kern-license");
const priv = path.join(dir, "private.pem");
const pubFile = path.join(root, "packages/daemon/src/license-pubkey.ts");
const [cmd, ...rest] = process.argv.slice(2);
const opts: Record<string, string | true> = {}; const pos: string[] = [];
for (let i = 0; i < rest.length; i++) { if (rest[i].startsWith("--")) opts[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true; else pos.push(rest[i]); }

if (cmd === "init") {
  if (fs.existsSync(priv) && !opts.force) { console.error(`Ya existe una clave privada en ${priv}.\nSi creas otra, TODAS las licencias ya vendidas dejarán de ser válidas. Usa --force solo si de verdad quieres eso.`); process.exit(1); }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(priv, privateKey.export({ type: "pkcs8", format: "pem" }) as string, { mode: 0o600 });
  const pub = (publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64url");
  fs.writeFileSync(pubFile, fs.readFileSync(pubFile, "utf8").replace(/LICENSE_PUBLIC_KEY = "[^"]*"/, `LICENSE_PUBLIC_KEY = "${pub}"`));
  console.log(`Listo.\n  Clave privada: ${priv}  (GUÁRDALA y haz copia; no la subas a ningún sitio)\n  Clave pública escrita en packages/daemon/src/license-pubkey.ts → haz commit de ese archivo y publica una versión nueva.`);
} else if (cmd === "issue") {
  if (!fs.existsSync(priv)) { console.error("Falta la clave privada. Ejecuta primero: npm run license -- init"); process.exit(1); }
  const name = String(opts.name ?? ""); if (!name) { console.error('Falta --name "Cliente"'); process.exit(1); }
  const now = Date.now(), days = opts.days ? Number(opts.days) : 0;
  const info = { id: crypto.randomBytes(6).toString("hex"), name, plan: String(opts.plan ?? "comercial"), iat: now, exp: days > 0 ? now + days * 86400_000 : 0 };
  console.log(signKey(info, fs.readFileSync(priv, "utf8")));
  console.error(`\nLicencia ${info.id} para «${name}» ${info.exp ? "hasta " + new Date(info.exp).toISOString().slice(0, 10) : "sin vencimiento"}.`);
} else if (cmd === "verify") {
  const v = verifyKey(pos[0] ?? "");
  console.log(v.ok ? `VÁLIDA: ${v.info.name} (${v.info.plan}) ${v.info.exp ? "vence " + new Date(v.info.exp).toISOString().slice(0, 10) : "sin vencimiento"}` : `NO válida: ${v.reason}`);
  process.exit(v.ok ? 0 : 1);
} else {
  console.log("Uso: npm run license -- init | issue --name \"Cliente\" [--days N] [--plan P] | verify KERN-…");
}
