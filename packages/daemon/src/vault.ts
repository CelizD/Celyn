// Cifrado de secretos en reposo. La clave maestra vive en el almacén del sistema:
//   Windows → DPAPI (clave protegida para tu usuario)   macOS → Llavero   Linux → Secret Service (secret-tool)
// Si no hay almacén disponible, los secretos quedan en texto plano con permisos 600 (como antes).
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { writeAtomic } from "./store.js";

export type Protection = "dpapi" | "keychain" | "secret-service" | "none";
let retryAt = 0;
let cached: { key: Buffer | null; how: Protection } | undefined;

const run = (cmd: string, args: string[], input?: string, env?: Record<string, string>) =>
  new Promise<string>((res, rej) => {
    const p = execFile(cmd, args, { timeout: 15000, env: { ...process.env, ...env } }, (e, out, err) => (e ? rej(Object.assign(e, { stderr: String(err) })) : res(out)));
    if (input !== undefined) p.stdin?.end(input);
  });

const PS = (script: string, env: Record<string, string>) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security; " + script], undefined, env).then((s) => s.trim());

async function winKey(): Promise<Buffer> {
  const file = path.join(KERN_HOME, "master.key");
  try {
    const prot = (await fs.readFile(file, "utf8")).trim();
    const b64 = await PS("[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:KERN_IN),$null,'CurrentUser'))", { KERN_IN: prot });
    return Buffer.from(b64, "base64");
  } catch (e: any) {
    if (e?.code !== "ENOENT") throw e;
  }
  const key = crypto.randomBytes(32);
  const prot = await PS("[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String($env:KERN_IN),$null,'CurrentUser'))", { KERN_IN: key.toString("base64") });
  await writeAtomic(file, prot, 0o600);
  return key;
}

async function macKey(): Promise<Buffer> {
  try { return Buffer.from((await run("security", ["find-generic-password", "-s", "Kern", "-a", "master", "-w"])).trim(), "base64"); }
  catch (e: any) { if (e?.code !== 44) throw e; } // 44 = no existe. Con el llavero bloqueado NO se crea otra: pisaría la clave que descifra los secretos
  const key = crypto.randomBytes(32);
  await run("security", ["add-generic-password", "-s", "Kern", "-a", "master", "-U", "-w", key.toString("base64")]);
  return key;
}

async function linuxKey(): Promise<Buffer> {
  try { const v = (await run("secret-tool", ["lookup", "service", "kern", "account", "master"])).trim(); if (v) return Buffer.from(v, "base64"); } catch (e: any) { if (e?.code === "ENOENT" || String(e?.stderr ?? "").trim()) throw e; } // «no existe» no escribe nada en stderr; un llavero bloqueado sí
  const key = crypto.randomBytes(32);
  await run("secret-tool", ["store", "--label=Kern", "service", "kern", "account", "master"], key.toString("base64"));
  return key;
}

let loading: Promise<{ key: Buffer | null; how: Protection }> | undefined;
/** La clave se pide una sola vez aunque lleguen varias peticiones a la vez (si no, cada una crearía la suya) */
export const masterKey = () => (loading ??= loadKey().finally(() => { loading = undefined; }));
async function loadKey(): Promise<{ key: Buffer | null; how: Protection }> {
  if (cached && (!retryAt || Date.now() < retryAt)) return cached;
  retryAt = 0;
  if (process.env.KERN_NO_KEYCHAIN) return (cached = { key: null, how: "none" });
  try {
    const p = process.platform;
    const key = p === "win32" ? await winKey() : p === "darwin" ? await macKey() : await linuxKey();
    cached = key.length === 32 ? { key, how: p === "win32" ? "dpapi" : p === "darwin" ? "keychain" : "secret-service" } : { key: null, how: "none" };
  } catch (e: any) {
    cached = { key: null, how: "none" };
    if (e?.code !== "ENOENT") retryAt = Date.now() + 60_000; // hay almacén pero no responde (p. ej. bloqueado): se reintenta
  }
  return cached;
}
/** Solo para pruebas */
export const _setKeyForTests = (key: Buffer | null) => { retryAt = 0; cached = { key, how: key ? "keychain" : "none" }; };

const PREFIX = "enc1:";
export const isEncrypted = (v: string) => v.startsWith(PREFIX);

export function encrypt(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
export function decrypt(blob: string, key: Buffer): string {
  const b = Buffer.from(blob.slice(PREFIX.length), "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
