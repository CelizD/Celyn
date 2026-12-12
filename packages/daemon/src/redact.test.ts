import { describe, it, expect, vi } from "vitest";
import { redact, makeStreamRedactor } from "./redact.js";

describe("redact", () => {
  it("tacha tokens, claves y contraseñas de URLs", () => {
    const t = redact([
      "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "export API_KEY=abcd1234efgh",
      "postgres://admin:SuperSecreta@db.local:5432/x",
      "Authorization: Bearer abcdefghijklmnop123456",
      "password=hunter2hunter2",
      "AWS AKIAABCDEFGHIJKLMNOP",
    ].join("\n"));
    for (const s of ["ghp_abc", "abcd1234efgh", "SuperSecreta", "abcdefghijklmnop123456", "hunter2hunter2", "AKIAABCDEFGHIJKLMNOP"]) expect(t).not.toContain(s);
    expect(t).toContain("postgres://admin:••••••@db.local");
  });
  it("descarta el texto pendiente al revocar el visor", () => {
    vi.useFakeTimers();
    try { const emit = vi.fn(); const r = makeStreamRedactor(emit); r.push("pending"); r.discard(); vi.advanceTimersByTime(1000); expect(emit).not.toHaveBeenCalled(); } finally { vi.useRealTimers(); }
  });
  it("no toca texto normal", () => {
    expect(redact("npm run build\nCompilado en 3 s")).toBe("npm run build\nCompilado en 3 s");
  });
  it("el flujo no deja pasar un secreto partido en dos fragmentos", () => {
    vi.useFakeTimers();
    const out: string[] = [];
    const r = makeStreamRedactor((s) => out.push(s));
    r.push("export TOKEN=abc"); r.push("def123456\nhola\n");
    r.flush();
    expect(out.join("")).not.toContain("abcdef123456");
    expect(out.join("")).toContain("hola");
    vi.useRealTimers();
  });
});
