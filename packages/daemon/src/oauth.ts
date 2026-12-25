import { envv } from "./env.js";
// Inicio de sesión por «flujo de dispositivo» (RFC 8628): sin servidor de callback ni secreto de cliente.
// Celyn muestra un código; el usuario lo introduce en GitHub/GitLab y Celyn recibe el token y lo guarda (nunca lo devuelve a la interfaz).
import crypto from "node:crypto";
import { secret, setSecret, gitlabBase } from "./integrations.js";

export type Provider = "github" | "gitlab";
interface Pending { provider: Provider; device: string; tokenUrl: string; clientId: string; expires: number }
const pending = new Map<string, Pending>();

const GH = () => (envv("GITHUB_OAUTH") ?? "https://github.com").replace(/\/+$/, "");

async function cfg(p: Provider) {
  if (p === "github") return { device: GH() + "/login/device/code", token: GH() + "/login/oauth/access_token", scope: "repo read:user", clientId: await secret("github_client_id"), store: "github_token" as const };
  const b = await gitlabBase();
  return { device: b + "/oauth/authorize_device", token: b + "/oauth/token", scope: "read_api", clientId: await secret("gitlab_client_id"), store: "gitlab_token" as const };
}

async function form(url: string, body: Record<string, string>) {
  const r = await fetch(url, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  try { return JSON.parse(text); } catch { throw new Error(`Respuesta inesperada de ${new URL(url).host} (${r.status})`); }
}

export async function oauthStart(provider: Provider) {
  const c = await cfg(provider);
  if (!c.clientId) throw new Error(`Falta el Client ID de ${provider === "github" ? "GitHub" : "GitLab"}. Regístralo una vez (ver README) y guárdalo con «Configurar Client ID».`);
  const j = await form(c.device, { client_id: c.clientId, scope: c.scope });
  if (!j.device_code) throw new Error(String(j.error_description ?? j.error ?? "No se pudo iniciar el inicio de sesión"));
  const id = crypto.randomBytes(9).toString("base64url");
  pending.set(id, { provider, device: j.device_code, tokenUrl: c.token, clientId: c.clientId, expires: Date.now() + (j.expires_in ?? 900) * 1000 });
  return { id, user_code: j.user_code as string, verification_uri: (j.verification_uri_complete ?? j.verification_uri) as string, interval: Number(j.interval ?? 5), expires_in: Number(j.expires_in ?? 900) };
}

export async function oauthPoll(id: string): Promise<{ status: "pending" | "slow" | "ok" | "error"; message?: string }> {
  const p = pending.get(id);
  if (!p) return { status: "error", message: "Sesión de inicio desconocida o caducada" };
  if (p.expires < Date.now()) { pending.delete(id); return { status: "error", message: "El código caducó; empieza de nuevo" }; }
  const j = await form(p.tokenUrl, { client_id: p.clientId, device_code: p.device, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
  if (j.access_token) {
    await setSecret(p.provider === "github" ? "github_token" : "gitlab_token", String(j.access_token));
    pending.delete(id);
    return { status: "ok" };
  }
  if (j.error === "authorization_pending") return { status: "pending" };
  if (j.error === "slow_down") return { status: "slow" };
  pending.delete(id);
  return { status: "error", message: j.error === "access_denied" ? "Rechazaste el acceso" : String(j.error_description ?? j.error ?? "Error de autorización") };
}
