import crypto from "node:crypto";

export interface Share { token: string; shareId: string; id: string; expires: number; redact: boolean }
type EndReason = "revoked" | "expired" | "terminal";
interface Entry { share: Share; timer: NodeJS.Timeout; listeners: Set<(reason: EndReason) => void> }
const shares = new Map<string, Entry>();
export const MAX_SHARES = 100;
export const MAX_VIEWERS_PER_SHARE = 10;

function end(token: string, reason: EndReason): boolean {
  const entry = shares.get(token);
  if (!entry) return false;
  shares.delete(token);
  clearTimeout(entry.timer);
  for (const listener of entry.listeners) listener(reason);
  entry.listeners.clear();
  return true;
}

export function createShare(id: string, minutes: number, redact = true): Share {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new RangeError("Duración inválida");
  if (shares.size >= MAX_SHARES) throw new RangeError("Límite de enlaces alcanzado");
  const share = { token: crypto.randomBytes(32).toString("base64url"), shareId: crypto.randomUUID(), id, expires: Date.now() + minutes * 60_000, redact };
  const timer = setTimeout(() => end(share.token, "expired"), minutes * 60_000);
  timer.unref();
  shares.set(share.token, { share, timer, listeners: new Set() });
  return share;
}
export function getShare(token: string): Share | null {
  const entry = shares.get(token);
  if (!entry) return null;
  if (entry.share.expires <= Date.now()) { end(token, "expired"); return null; }
  return entry.share;
}
export function subscribeShare(token: string, listener: (reason: EndReason) => void): (() => void) | null {
  if (!getShare(token)) return null;
  const entry = shares.get(token)!;
  if (entry.listeners.size >= MAX_VIEWERS_PER_SHARE) return null;
  entry.listeners.add(listener);
  return () => { entry.listeners.delete(listener); };
}
export function revokeShare(identifier?: string): boolean {
  if (identifier !== undefined) {
    if (shares.has(identifier)) return end(identifier, "revoked");
    for (const [token, entry] of shares) if (entry.share.shareId === identifier) return end(token, "revoked");
    return false;
  }
  const n = shares.size;
  for (const token of shares.keys()) end(token, "revoked");
  return n > 0;
}
export function endTerminalShares(id: string): void {
  for (const [token, entry] of shares) if (entry.share.id === id) end(token, "terminal");
}
export const listShares = () => [...shares.keys()].flatMap(token => {
  const s = getShare(token);
  return s ? [{ id: s.id, shareId: s.shareId, expires: s.expires, redact: s.redact }] : [];
});
