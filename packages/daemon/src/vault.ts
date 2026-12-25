import { envv, scrubEnv } from "./env.js";
// Cifrado de secretos en reposo. La clave maestra vive en el almacén del sistema:
//   Windows → DPAPI (clave protegida para tu usuario)   macOS → Llavero   Linux → Secret Service (secret-tool)
// Si no hay almacén disponible, el vault permanece bloqueado: nunca hay fallback plano.
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";

export type Protection = "dpapi" | "keychain" | "secret-service" | "external" | "none";
const suppliedKey = envv("VAULT_KEY");
scrubEnv("VAULT_KEY");
let cached: { key: Buffer | null; how: Protection } | undefined;

const run = (cmd: string, args: string[], input?: string, env?: Record<string, string>) =>
  new Promise<string>((res, rej) => {
    const p = execFile(cmd, args, { timeout: 15000, env: { ...process.env, ...env } }, (e, out) => (e ? rej(e) : res(out)));
    if (input !== undefined) p.stdin?.end(input);
  });

const PS = (script: string, env: Record<string, string>) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security; " + script], undefined, env).then((s) => s.trim());

async function winKey(allowCreate: boolean): Promise<Buffer> {
  const file = path.join(KERN_HOME, "master.key");
  try {
    const prot = (await fs.readFile(file, "utf8")).trim();
    const b64 = await PS("[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:KERN_IN),$null,'CurrentUser'))", { KERN_IN: prot });
    return Buffer.from(b64, "base64");
  } catch (e: any) {
    if (e?.code !== "ENOENT" || !allowCreate) throw e;
  }
  const key = crypto.randomBytes(32);
  const prot = await PS("[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String($env:KERN_IN),$null,'CurrentUser'))", { KERN_IN: key.toString("base64") });
  await fs.mkdir(KERN_HOME, { recursive: true, mode: 0o700 });
  await fs.writeFile(file, prot, { mode: 0o600, flag: "wx" });
  return key;
}

async function macKey(allowCreate: boolean): Promise<Buffer> {
  try { return Buffer.from((await run("security", ["find-generic-password", "-s", "Kern", "-a", "master", "-w"])).trim(), "base64"); } catch (e: any) { if (!allowCreate || e?.code !== 44) throw e; }
  const key = crypto.randomBytes(32);
  await run("security", ["add-generic-password", "-s", "Kern", "-a", "master", "-w", key.toString("base64")]);
  return key;
}

async function linuxKey(allowCreate: boolean): Promise<Buffer> {
  try { const v = (await run("secret-tool", ["lookup", "service", "kern", "account", "master"])).trim(); if (v) return Buffer.from(v, "base64"); } catch (e: any) { if (!allowCreate || e?.code !== 1) throw e; }
  if (!allowCreate) throw new Error("Vault bloqueado");
  const key = crypto.randomBytes(32);
  await run("secret-tool", ["store", "--label=Kern", "service", "kern", "account", "master"], key.toString("base64"));
  return key;
}

let inFlight: Promise<{ key: Buffer | null; how: Protection }> | undefined;
async function resolveKey(): Promise<{ key: Buffer | null; how: Protection }> {
  if (envv("NO_KEYCHAIN")) return { key: null, how: "none" };
  if (suppliedKey !== undefined) {
    const k = Buffer.from(suppliedKey, "base64");
    return k.length === 32 && k.toString("base64") === suppliedKey ? { key: k, how: "external" } : { key: null, how: "none" };
  }
  try {
    // Never generate a replacement key when an existing encrypted vault cannot be unlocked.
    let allowCreate = true;
    try {
      const raw = JSON.parse(await fs.readFile(path.join(KERN_HOME, "secrets.json"), "utf8"));
      allowCreate = !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.values(raw).every(v => typeof v === "string" && !isEncrypted(v));
    } catch (e: any) { if (e?.code !== "ENOENT") allowCreate = false; }
    const p = process.platform;
    const key = p === "win32" ? await winKey(allowCreate) : p === "darwin" ? await macKey(allowCreate) : await linuxKey(allowCreate);
    return key.length === 32 ? { key, how: p === "win32" ? "dpapi" : p === "darwin" ? "keychain" : "secret-service" } : { key: null, how: "none" };
  } catch { return { key: null, how: "none" }; }
}
export async function masterKey(): Promise<{ key: Buffer | null; how: Protection }> {
  if (cached) return cached;
  if (!inFlight) inFlight = resolveKey().then(result => { if (result.key) cached = result; return result; }).finally(() => { inFlight = undefined; });
  return inFlight;
}
/** Solo para pruebas */
export const _setKeyForTests = (key: Buffer | null) => { cached = { key, how: key ? "keychain" : "none" }; };

const PREFIX = "enc2:";
export const isEncrypted = (v: string) => /^enc\d+:/.test(v);

export function encrypt(plain: string, key: Buffer, name = ""): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(name));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
export function decrypt(blob: string, key: Buffer, name = ""): string {
  if (!blob.startsWith("enc1:") && !blob.startsWith(PREFIX)) throw new Error("Formato cifrado desconocido");
  const encoded = blob.slice(PREFIX.length);
  const b = Buffer.from(encoded, "base64");
  if (b.length < 28 || b.toString("base64") !== encoded) throw new Error("Formato cifrado inválido");
  const d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  if (blob.startsWith(PREFIX)) d.setAAD(Buffer.from(name));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
