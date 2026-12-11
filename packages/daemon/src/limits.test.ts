import { describe, expect, it } from "vitest";
import { parseJson, terminalMessage, validateHttp, RateLimit } from "./limits.js";

describe("F06.06 bounded schemas", () => {
  it("rejects malformed, deep, excessive and prototype-polluting JSON", () => {
    for (const text of ["{", "[".repeat(40) + "]".repeat(40), JSON.stringify(Array(26000).fill(0)), '{"__proto__":{"x":1}}']) {
      expect(() => parseJson(text)).toThrow();
    }
    expect(parseJson('{"panels":[]}')).toEqual({ panels: [] });
  });
  it("rejects null, arrays and invalid typed HTTP fields", () => {
    for (const v of [null, [], { query: [] }, { db: 42 }]) expect(() => validateHttp("/api/sql", v)).toThrow();
    expect(() => validateHttp("/api/sql", { db: "@test", query: "select 1" })).not.toThrow();
    expect(() => validateHttp("/api/hooks", [])).not.toThrow();
  });
  it("checks terminal IDs, opcodes, dimensions and data", () => {
    for (const v of [null, { type: "unknown", id: "x" }, { type: "kill", id: "../escape" }, { type: "input", id: "x", data: 1 }, { type: "resize", id: "x", cols: 5000, rows: 2 }]) {
      expect(() => terminalMessage(JSON.stringify(v))).toThrow();
    }
    expect(terminalMessage('{"type":"create","id":"t-1","rows":24,"cols":80}')).toMatchObject({ type: "create", id: "t-1" });
  });
  it("bounds bursts and refills", () => {
    const rate = new RateLimit(2, 2), now = Date.now();
    expect(rate.take(now)).toBe(true);
    expect(rate.take(now)).toBe(true);
    expect(rate.take(now)).toBe(false);
    expect(rate.take(now + 500)).toBe(true);
    expect(rate.take(now + 500)).toBe(false);
  });
});

it("rejects invalid legacy route fields before dispatch", () => {
  for (const [route, data] of [
    ["/api/settings", { historyRecord: "false" }],
    ["/api/agents", { id: "../escape", repo: "/tmp" }],
    ["/api/git/stage", { paths: [42] }],
    ["/api/tasks", { tasks: null }],
    ["/api/hooks", [{ event: 4 }]],
    ["/api/http", { headers: { authorization: [] } }],
  ] as const) expect(() => validateHttp(route, data)).toThrow();
});
