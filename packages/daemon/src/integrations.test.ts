import { describe, it, expect } from "vitest";
import { ciState, parseRepo, parseGitlabProject, gitlabCi } from "./integrations.js";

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
  it("parseGitlabProject", () => {
    expect(parseGitlabProject("https://gitlab.com/grp/sub/proj.git\n", "gitlab.com")).toBe("grp/sub/proj");
    expect(parseGitlabProject("git@gitlab.com:grp/proj.git", "gitlab.com")).toBe("grp/proj");
    expect(parseGitlabProject("git@git.empresa.com:eq/app.git", "git.empresa.com")).toBe("eq/app");
    expect(parseGitlabProject("https://github.com/a/b.git", "gitlab.com")).toBeNull();
  });
  it("gitlabCi", () => {
    expect(gitlabCi("success")).toBe("success");
    expect(gitlabCi("failed")).toBe("failure");
    expect(gitlabCi("running")).toBe("pending");
    expect(gitlabCi(undefined)).toBe("none");
  });
});
