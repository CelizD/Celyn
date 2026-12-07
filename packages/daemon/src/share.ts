import crypto from "node:crypto";

export interface Share { token: string; id: string; expires: number; redact: boolean }
const shares = new Map<string, Share>();

export function createShare(id: string, minutes: number, redact = true): Share {
  const mins = Math.min(Math.max(Math.round(minutes) || 30, 1), 24 * 60);
  const s = { token: crypto.randomBytes(18).toString("base64url"), id, expires: Date.now() + mins * 60_000, redact };
  shares.set(s.token, s);
  return s;
}
/** Devuelve el enlace si existe y no ha caducado */
export function getShare(token: string): Share | null {
  const s = shares.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) { shares.delete(token); return null; }
  return s;
}
export const revokeShare = (token?: string) => { if (token) return shares.delete(token); const n = shares.size; shares.clear(); return n > 0; };
export const listShares = () => [...shares.values()].filter((s) => getShare(s.token)).map(({ id, expires, token }) => ({ id, expires, token }));
