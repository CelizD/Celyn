import crypto from "node:crypto";

export interface Share { token: string; id: string; expires: number; redact: boolean }
const shares = new Map<string, Share>();
const viewers = new Map<string, Set<() => void>>();

/** Apunta un visor conectado para poder cortarlo al revocar; devuelve la función para darlo de baja */
export function addViewer(token: string, close: () => void): () => void {
  const set = viewers.get(token) ?? new Set<() => void>();
  viewers.set(token, set.add(close));
  return () => { set.delete(close); if (!set.size) viewers.delete(token); };
}
const disconnect = (token: string) => { const set = viewers.get(token); viewers.delete(token); set?.forEach((close) => close()); };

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
export const revokeShare = (token?: string) => {
  if (token) { disconnect(token); return shares.delete(token); }
  const n = shares.size;
  shares.clear();
  [...viewers.keys()].forEach(disconnect);
  return n > 0;
};
export const listShares = () => [...shares.values()].filter((s) => getShare(s.token)).map(({ id, expires, token }) => ({ id, expires, token }));
