import { describe, it, expect, vi } from "vitest";
import { createShare, getShare, revokeShare } from "./share.js";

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
});
