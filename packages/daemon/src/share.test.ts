import { describe, it, expect, vi, afterEach } from "vitest";
import { createShare, getShare, revokeShare, listShares, subscribeShare, endTerminalShares, MAX_VIEWERS_PER_SHARE } from "./share.js";

describe("share", () => {
  afterEach(() => { revokeShare(); vi.useRealTimers(); });
  it("caduca exactamente al límite, notifica y elimina el enlace sin tráfico", () => {
    vi.useFakeTimers();
    const s = createShare("t1", 1);
    const close = vi.fn();
    expect(subscribeShare(s.token, close)).not.toBeNull();
    vi.advanceTimersByTime(59_999);
    expect(getShare(s.token)?.id).toBe("t1");
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close.mock.calls).toEqual([["expired"]]);
    expect(getShare(s.token)).toBeNull();
    expect(subscribeShare(s.token, vi.fn())).toBeNull();
  });
  it("revoca todos los invitados de un enlace sin afectar otro", () => {
    const s = createShare("t1", 5), other = createShare("t2", 5);
    const a = vi.fn(), b = vi.fn(), c = vi.fn();
    subscribeShare(s.token, a); subscribeShare(s.token, b); subscribeShare(other.token, c);
    expect(JSON.stringify(listShares())).not.toContain(s.token);
    expect(revokeShare(s.shareId)).toBe(true);
    expect(a.mock.calls).toEqual([["revoked"]]);
    expect(b.mock.calls).toEqual([["revoked"]]);
    expect(c).not.toHaveBeenCalled();
    expect(getShare(other.token)).not.toBeNull();
    expect(revokeShare(s.token)).toBe(false);
    expect(revokeShare()).toBe(true);
    expect(c.mock.calls).toEqual([["revoked"]]);
  });
  it("cierre terminal, límite de espectadores y limpieza de desconexiones", () => {
    const s = createShare("t1", 5), other = createShare("t2", 5);
    const calls = Array.from({ length: MAX_VIEWERS_PER_SHARE }, () => vi.fn());
    const unsub = calls.map(c => subscribeShare(s.token, c));
    expect(subscribeShare(s.token, vi.fn())).toBeNull();
    unsub[0]!();
    expect(subscribeShare(s.token, vi.fn())).not.toBeNull();
    endTerminalShares("t1");
    expect(calls[0]).not.toHaveBeenCalled();
    for (const c of calls.slice(1)) expect(c.mock.calls).toEqual([["terminal"]]);
    expect(getShare(s.token)).toBeNull();
    expect(getShare(other.token)).not.toBeNull();
    for (const value of [0, -1, 1.5, 1441, NaN]) expect(() => createShare("t3", value)).toThrow();
  });
});
