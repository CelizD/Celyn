import { envv } from "./env.js";
// Claves de licencia comerciales: firmadas con Ed25519 y comprobadas sin internet ni servidor.
// Una clave es `KERN-<datos>.<firma>`. La clave privada con la que se firman nunca está en el repositorio ni en la app.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { KERN_HOME } from "./layouts.js";
import { LICENSE_PUBLIC_KEY } from "./license-pubkey.js";

export interface LicenseInfo { id: string; name: string; plan: string; iat: number; exp: number /* 0 = sin vencimiento */ }
export type Verdict = { ok: true; info: LicenseInfo } | { ok: false; reason: "formato" | "firma" | "vencida" | "sin-clave"; info?: LicenseInfo };

const PREFIX = "KERN-";
export const publicKey = () => envv("LICENSE_PUBKEY") ?? LICENSE_PUBLIC_KEY;
const pubObj = (pub: string) => crypto.createPublicKey({ key: Buffer.from(pub, "base64url"), format: "der", type: "spki" });

/** Firma una licencia con la clave privada (PEM). Solo lo usa el script del vendedor. */
export function signKey(info: LicenseInfo, privatePem: string): string {
  const data = Buffer.from(JSON.stringify(info)).toString("base64url");
  const sig = crypto.sign(null, Buffer.from(data), crypto.createPrivateKey(privatePem)).toString("base64url");
  return `${PREFIX}${data}.${sig}`;
}

export function verifyKey(key: string, pub = publicKey(), now = Date.now()): Verdict {
  if (!pub) return { ok: false, reason: "sin-clave" };
  const k = String(key ?? "").trim();
  if (!k.startsWith(PREFIX) || k.length > 2000) return { ok: false, reason: "formato" };
  const [data, sig, extra] = k.slice(PREFIX.length).split(".");
  if (!data || !sig || extra !== undefined) return { ok: false, reason: "formato" };
  let info: LicenseInfo;
  try {
    info = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (typeof info.id !== "string" || typeof info.name !== "string" || typeof info.plan !== "string" || !Number.isFinite(info.iat) || !Number.isFinite(info.exp)) return { ok: false, reason: "formato" };
  } catch { return { ok: false, reason: "formato" }; }
  let good = false;
  try { good = crypto.verify(null, Buffer.from(data), pubObj(pub), Buffer.from(sig, "base64url")); } catch { return { ok: false, reason: "firma" }; }
  if (!good) return { ok: false, reason: "firma" };
  if (info.exp && now > info.exp) return { ok: false, reason: "vencida", info };
  return { ok: true, info };
}

const FILE = () => path.join(KERN_HOME, "license.key");
export type LicenseStatus =
  | { state: "noncommercial"; configured: boolean }
  | { state: "commercial"; name: string; plan: string; exp: number }
  | { state: "expired"; name: string; exp: number }
  | { state: "invalid"; reason: string };

export async function licenseStatus(now = Date.now()): Promise<LicenseStatus> {
  const configured = !!publicKey();
  const key = await fs.readFile(FILE(), "utf8").catch(() => "");
  if (!key.trim()) return { state: "noncommercial", configured };
  const v = verifyKey(key, publicKey(), now);
  if (v.ok) return { state: "commercial", name: v.info.name, plan: v.info.plan, exp: v.info.exp };
  if (v.reason === "vencida" && v.info) return { state: "expired", name: v.info.name, exp: v.info.exp };
  return { state: "invalid", reason: v.reason };
}

const WHY: Record<string, string> = { formato: "La clave no tiene el formato correcto: cópiala completa, empieza por KERN-.", firma: "La clave no es válida (la firma no coincide).", vencida: "La licencia ya venció.", "sin-clave": "Esta versión de Celyn no tiene licencias comerciales configuradas." };
export async function activateKey(key: string) {
  const v = verifyKey(key);
  if (!v.ok) throw new Error(WHY[v.reason]);
  await fs.mkdir(KERN_HOME, { recursive: true });
  await fs.writeFile(FILE(), key.trim(), { mode: 0o600 });
  return v.info;
}
export const removeKey = () => fs.rm(FILE(), { force: true });
