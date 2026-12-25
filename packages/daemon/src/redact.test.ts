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
  const BEGIN = "-----" + "BEGIN"; // partido: el escáner de secretos del repositorio no debe confundirlo con una clave de verdad
  it("el flujo oculta el cuerpo de una clave privada repartida en varios fragmentos", () => {
    let out = "";
    const r = makeStreamRedactor((s) => (out += s));
    r.push(`${BEGIN} PRIVATE KEY-----\r\n`); r.push("CUERPOFALSO123\r\n"); r.push("-----END PRIVATE KEY-----\r\n"); r.push("despues\r\n");
    expect(out).not.toContain("CUERPOFALSO123");
    expect(out).toContain("despues");
  });
  it("sigue ocultando si el visor entra a mitad de una clave", () => {
    let out = "";
    const r = makeStreamRedactor((s) => (out += s));
    r.prime(`${BEGIN} RSA PRIVATE KEY-----\nAAAA\n`);
    r.push("CUERPOFALSO456\n-----END RSA PRIVATE KEY-----\nfin\n");
    expect(out).not.toContain("CUERPOFALSO456");
    expect(out).toContain("fin");
  });
  it("una mención suelta del encabezado no deja mudo al visor para siempre", () => {
    let out = "";
    const r = makeStreamRedactor((s) => (out += s));
    r.push(`grep '${BEGIN} PRIVATE KEY-----' *\n`);
    r.push("x".repeat(20_001) + "\n"); r.push("vuelve\n");
    expect(out).toContain("vuelve");
  });
});
