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
  it("vincula cada valor a su nombre y rechaza manipulación", () => {
    const value = encrypt("secret", key, "github_token");
    expect(decrypt(value, key, "github_token")).toBe("secret");
    expect(() => decrypt(value, key, "gitlab_token")).toThrow();
    expect(() => decrypt("enc2:bad", key)).toThrow();
    const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", key, iv); const ct = Buffer.concat([c.update("legacy"), c.final()]);
    expect(decrypt("enc1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64"), key, "old")).toBe("legacy");
  });
  it("cada cifrado es distinto y una clave ajena falla", () => {
    expect(encrypt("a", key)).not.toBe(encrypt("a", key));
    expect(() => decrypt(encrypt("a", key), crypto.randomBytes(32))).toThrow();
  });
});
