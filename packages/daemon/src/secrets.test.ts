import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("secretos cifrados en disco", () => {
  it("se guardan cifrados, se leen en claro y los antiguos en texto plano se migran", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-sec-"));
    process.env.KERN_HOME = home;
    const vault = await import("./vault.js");
    const { setSecret, secret, secretNames } = await import("./integrations.js");
    vault._setKeyForTests(crypto.randomBytes(32));
    await setSecret("github_token", "ghp_secreto_123");
    const file = path.join(home, "secrets.json");
    expect(fs.readFileSync(file, "utf8")).not.toContain("ghp_secreto_123");
    expect(await secret("github_token")).toBe("ghp_secreto_123");
    expect(await secretNames()).toContain("github_token");
    // archivo antiguo en texto plano
    fs.writeFileSync(file, JSON.stringify({ linear_key: "lin_antiguo" }));
    expect(await secret("linear_key")).toBe("lin_antiguo");
    await new Promise((r) => setTimeout(r, 200));
    expect(fs.readFileSync(file, "utf8")).not.toContain("lin_antiguo");
    // sin clave disponible, lo cifrado no se puede leer
    vault._setKeyForTests(null);
    expect(await secret("linear_key")).toBe("");
  });
});
