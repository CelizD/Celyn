import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { encrypt, decrypt, isEncrypted } from "./vault.js";

describe("vault", () => {
  const key = crypto.randomBytes(32);
  it("cifra y descifra, y no deja el texto a la vista", () => {
    const e = encrypt("ghp_secreto", key);
    expect(isEncrypted(e)).toBe(true);
    expect(e).not.toContain("secreto");
    expect(decrypt(e, key)).toBe("ghp_secreto");
  });
  it("cada cifrado es distinto y una clave ajena falla", () => {
    expect(encrypt("a", key)).not.toBe(encrypt("a", key));
    expect(() => decrypt(encrypt("a", key), crypto.randomBytes(32))).toThrow();
  });
});
