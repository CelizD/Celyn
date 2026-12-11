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
    // Migration is awaited before returning an unlocked value.
    expect(fs.readFileSync(file, "utf8")).not.toContain("lin_antiguo");
    // sin clave disponible, lo cifrado no se puede leer
    vault._setKeyForTests(null);
    const original = fs.readFileSync(file, "utf8");
    expect(await secret("linear_key")).toBe("");
    await expect(setSecret("github_token", "nuevo")).rejects.toThrow(/Vault bloqueado/);
    await expect(setSecret("linear_key", "")).rejects.toThrow(/Vault bloqueado/);
    expect(fs.readFileSync(file, "utf8")).toBe(original);
    fs.writeFileSync(file, JSON.stringify({ linear_key: "plain-old" }));
    await expect(setSecret("github_token", "nuevo")).rejects.toThrow();
    expect(await secret("linear_key")).toBe("");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).linear_key).toBe("plain-old");
    const key = crypto.randomBytes(32);
    vault._setKeyForTests(key);
    await Promise.all([setSecret("github_token", "first"), setSecret("gitlab_token", "second")]);
    expect(await secret("github_token")).toBe("first");
    expect(await secret("gitlab_token")).toBe("second");
    expect(await secret("linear_key")).toBe("plain-old");
    const mixed = JSON.stringify({ github_token: vault.encrypt("first", key, "github_token"), gitlab_token: vault.encrypt("bad", crypto.randomBytes(32), "gitlab_token"), linear_key: "legacy" });
    fs.writeFileSync(file, mixed);
    await expect(setSecret("linear_key", "new")).rejects.toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe(mixed);
    expect(await secret("github_token")).toBe("");
    fs.writeFileSync(file, "malformed");
    await expect(setSecret("linear_key", "new")).rejects.toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe("malformed");
    fs.unlinkSync(file);
    const { saveLayout, loadLayout } = await import("./layouts.js");
    const url = "postgres://fixture:synthetic-password@localhost/db";
    const layout = { panels: [{ type: "sql", props: { db: url } }] };
    const lf = path.join(home, "layouts", "legacy.json");
    fs.mkdirSync(path.dirname(lf), { recursive: true });
    fs.writeFileSync(lf, JSON.stringify(layout));
    vault._setKeyForTests(null);
    await expect(loadLayout("legacy")).rejects.toThrow();
    await expect(saveLayout("legacy", { panels: [] })).rejects.toThrow();
    expect(fs.readFileSync(lf, "utf8")).toContain("synthetic-password");
    vault._setKeyForTests(key);
    const migrated = await loadLayout("legacy") as typeof layout;
    expect(migrated.panels[0].props.db).toMatch(/^@migrated-/);
    expect(await secret("db:" + migrated.panels[0].props.db.slice(1))).toBe(url);
    expect(fs.readFileSync(lf, "utf8")).not.toContain("synthetic-password");
    expect(fs.readFileSync(file, "utf8")).not.toContain("synthetic-password");
  });
});
