import { describe, it, expect, vi } from "vitest";
import { createShare, getShare, revokeShare, addViewer } from "./share.js";

describe("share", () => {
  it("crea un enlace que caduca y se puede revocar", () => {
    vi.useFakeTimers();
    const s = createShare("t1", 5);
    expect(getShare(s.token)?.id).toBe("t1");
    vi.advanceTimersByTime(6 * 60_000);
    expect(getShare(s.token)).toBeNull();
    const s2 = createShare("t2", 5);
    revokeShare(s2.token);
    expect(getShare(s2.token)).toBeNull();
    expect(getShare("inventado")).toBeNull();
    vi.useRealTimers();
  });
  it("al revocar corta a los visores conectados", () => {
    const a = createShare("t1", 5), b = createShare("t2", 5);
    const ca = vi.fn(), cb = vi.fn(), gone = vi.fn();
    addViewer(a.token, ca); addViewer(b.token, cb); addViewer(a.token, gone)();
    revokeShare(a.token);
    expect(ca).toHaveBeenCalledOnce();
    expect(gone).not.toHaveBeenCalled();
    expect(cb).not.toHaveBeenCalled();
    revokeShare();
    expect(cb).toHaveBeenCalledOnce();
  });
});
