// AT-11 (F06.11): marca compatible. Una instalación v0.1.1 (~/.kern, KERN_*, claves KERN-) sigue funcionando sin migrar,
// y los nombres nuevos (CELYN_*, ~/.celyn) son equivalentes sin romper lo anterior.
import { test, expect, vi, afterEach } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { envv, scrubEnv, resolveHome } from "./env.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "celyn-brand-"));
const KEYS = ["CELYN_HOME", "KERN_HOME", "CELYN_PORT", "KERN_PORT", "CELYN_TOKEN", "KERN_TOKEN"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

test("CELYN_* tiene prioridad y KERN_* sigue funcionando; scrubEnv borra ambos", () => {
  delete process.env.CELYN_PORT; process.env.KERN_PORT = "1111";
  expect(envv("PORT")).toBe("1111");
  process.env.CELYN_PORT = "2222";
  expect(envv("PORT")).toBe("2222");
  process.env.CELYN_TOKEN = "a"; process.env.KERN_TOKEN = "b";
  scrubEnv("TOKEN");
  expect(process.env.CELYN_TOKEN).toBeUndefined(); expect(process.env.KERN_TOKEN).toBeUndefined();
  delete process.env.CELYN_PORT; delete process.env.KERN_PORT;
  expect(envv("PORT")).toBeUndefined();
});

test("directorio de datos: prioridad explícita, ~/.kern existente, ~/.celyn existente, y ~/.kern por defecto", () => {
  const h = tmp(); vi.spyOn(os, "homedir").mockReturnValue(h);
  delete process.env.CELYN_HOME; delete process.env.KERN_HOME;
  expect(resolveHome()).toBe(path.join(h, ".kern"));               // instalación nueva: se conserva el nombre histórico
  fs.mkdirSync(path.join(h, ".celyn"));
  expect(resolveHome()).toBe(path.join(h, ".celyn"));              // solo existe el nuevo
  fs.mkdirSync(path.join(h, ".kern"));
  expect(resolveHome()).toBe(path.join(h, ".kern"));               // v0.1.1 existente gana: no se abandonan datos
  process.env.KERN_HOME = "/x/legacy"; expect(resolveHome()).toBe("/x/legacy");
  process.env.CELYN_HOME = "/x/new"; expect(resolveHome()).toBe("/x/new");
});

test("AT-11: un home v0.1.1 (layouts + licencia KERN-) se lee igual con KERN_HOME y con CELYN_HOME, sin modificarlo", async () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, "layouts"));
  const layout = { v: 1, panels: [{ type: "terminal", cwd: "~/mi-app" }] };
  fs.writeFileSync(path.join(home, "layouts", "debug.json"), JSON.stringify(layout));
  const k = crypto.generateKeyPairSync("ed25519");
  const pem = k.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const pub = (k.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64url");
  const { signKey } = await import("./license.js");
  const key = signKey({ id: "x", name: "Acme", plan: "comercial", iat: 1, exp: 0 }, pem);
  expect(key.startsWith("KERN-")).toBe(true);                     // formato de clave ya emitido: no cambia
  fs.writeFileSync(path.join(home, "license.key"), key);
  const before = fs.readdirSync(home, { recursive: true }).sort().join();

  for (const name of ["KERN_HOME", "CELYN_HOME"]) {
    delete process.env.KERN_HOME; delete process.env.CELYN_HOME;
    process.env[name] = home; process.env.KERN_LICENSE_PUBKEY = pub;
    vi.resetModules();
    const L = await import("./layouts.js"), Li = await import("./license.js");
    expect(L.KERN_HOME).toBe(home);
    expect(await L.listLayouts()).toEqual(["debug"]);
    expect(await L.loadLayout("debug")).toMatchObject(layout);
    expect(await Li.licenseStatus()).toMatchObject({ state: "commercial", name: "Acme" });
  }
  delete process.env.KERN_LICENSE_PUBKEY;
  expect(fs.readdirSync(home, { recursive: true }).sort().join()).toBe(before);   // lectura sin migrar ni reescribir
});
