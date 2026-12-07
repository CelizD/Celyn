import { describe, it, expect } from "vitest";
import { shellFor } from "./agents.js";

describe("shellFor", () => {
  it("usa bash en Linux/Mac", () => {
    expect(shellFor('claude "$KERN_PROMPT"', "linux")).toEqual({ shell: "bash", args: ["-lc", 'claude "$KERN_PROMPT"'] });
  });
  it("traduce variables a PowerShell en Windows", () => {
    const r = shellFor('claude "$KERN_PROMPT" --mem $KERN_MEMORY', "win32");
    expect(r.shell).toBe("powershell.exe");
    expect(r.args[2]).toBe('claude "$env:KERN_PROMPT" --mem $env:KERN_MEMORY');
  });
  it("no duplica $env:", () => {
    expect(shellFor('echo $env:KERN_PROMPT', "win32").args[2]).toBe('echo $env:KERN_PROMPT');
  });
});
