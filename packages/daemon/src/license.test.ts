import { test, expect } from "vitest";
import crypto from "node:crypto";
import { signKey, verifyKey, type LicenseInfo } from "./license.js";

const pair = () => { const k = crypto.generateKeyPairSync("ed25519"); return { pem: k.privateKey.export({ type: "pkcs8", format: "pem" }) as string, pub: (k.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64url") }; };
const info = (over: Partial<LicenseInfo> = {}): LicenseInfo => ({ id: "abc", name: "Acme", plan: "comercial", iat: 1000, exp: 0, ...over });

test("una clave firmada se acepta; sin vencimiento no caduca", () => {
  const { pem, pub } = pair();
  const v = verifyKey(signKey(info(), pem), pub, 9e12);
  expect(v.ok && v.info.name).toBe("Acme");
});

test("rechaza claves alteradas, de otro vendedor, mal formadas y vencidas", () => {
  const a = pair(), b = pair();
  const key = signKey(info({ exp: 5000 }), a.pem);
  expect(verifyKey(key, a.pub, 4000).ok).toBe(true);
  expect(verifyKey(key, a.pub, 6000)).toMatchObject({ ok: false, reason: "vencida" });
  expect(verifyKey(key, b.pub, 4000)).toMatchObject({ ok: false, reason: "firma" });
  // cambiar el nombre o el vencimiento sin la clave privada invalida la firma
  const [data, sig] = key.slice(5).split(".");
  const forged = { ...JSON.parse(Buffer.from(data, "base64url").toString()), exp: 0 };
  expect(verifyKey(`KERN-${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`, a.pub, 6000)).toMatchObject({ ok: false, reason: "firma" });
  for (const bad of ["", "hola", "KERN-", "KERN-a.b.c", "KERN-%%%.%%%", "x".repeat(3000)]) expect(verifyKey(bad, a.pub).ok).toBe(false);
  expect(verifyKey(key, "")).toMatchObject({ ok: false, reason: "sin-clave" });
});
