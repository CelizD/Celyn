import { describe, it, expect } from "vitest";
import { ciState, parseRepo } from "./integrations.js";

describe("integrations", () => {
  it("parseRepo", () => {
    expect(parseRepo("https://github.com/CelizD/Kern.git\n")).toBe("CelizD/Kern");
    expect(parseRepo("git@github.com:a/b.git")).toBe("a/b");
    expect(parseRepo("https://gitlab.com/a/b.git")).toBeNull();
  });
  it("ciState", () => {
    expect(ciState("none", [])).toBe("none");
    expect(ciState("none", [{ status: "completed", conclusion: "success" }])).toBe("success");
    expect(ciState("none", [{ status: "completed", conclusion: "success" }, { status: "in_progress", conclusion: null }])).toBe("pending");
    expect(ciState("success", [{ status: "completed", conclusion: "failure" }])).toBe("failure");
    expect(ciState("failure", [])).toBe("failure");
  });
});
