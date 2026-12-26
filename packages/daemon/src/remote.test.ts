// Control desde el celular: cifrado, puente y permisos, con un puente de verdad y celulares simulados
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { Cipher, fromB64, hostHandshake, inbox, newPair, phoneHandshake, toB64, type Pair } from "./remotecrypto.js";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "kern-remote-"));
process.env.KERN_HOME = HOME;
process.env.KERN_VAULT_KEY = Buffer.alloc(32, 9).toString("base64"); // clave de prueba
const { Remote, relayUrl } = await import("./remote.js");
const { PtyManager } = await import("./pty.js");
const { AgentManager } = await import("./agents.js");
// @ts-expect-error el puente es JavaScript sin tipos: se despliega solo, sin compilar
const { createRelay } = await import("../../relay/relay.mjs");

const dist = fs.mkdtempSync(path.join(os.tmpdir(), "kern-dist-"));
fs.mkdirSync(path.join(dist, "assets")); fs.writeFileSync(path.join(dist, "remote.html"), "<p>celular</p>"); fs.writeFileSync(path.join(dist, "assets/a.js"), "1"); fs.writeFileSync(path.join(dist, "index.html"), "PRIVADO");
const until = async (f: () => unknown, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error("no ocurrió: " + f); };
const listen = async (relay: any) => { await new Promise<void>((r) => relay.server.listen(0, "127.0.0.1", () => r())); return `127.0.0.1:${relay.server.address().port}`; };

describe("cifrado entre celular y computadora", () => {
  const wire = () => { const a = inbox(), b = inbox(), seen: Uint8Array[] = []; return { seen, phone: { send: (x: Uint8Array) => { seen.push(x); b.push(x); }, next: a.next }, host: { send: (x: Uint8Array) => { seen.push(x); a.push(x); }, next: b.next } }; };
  const run = async (hostKey?: Uint8Array, hostIdSeen = "pc") => {
    const pc = await newPair(), cel = await newPair(), w = wire();
    const h = hostHandshake(w.host, { hostId: "pc", me: pc });
    const p = phoneHandshake(w.phone, { hostId: hostIdSeen, hostKey: hostKey ?? pc.pub, me: cel, hello: { name: "Mi celular", pair: "secreto-del-qr" } });
    p.catch(() => {});
    return { host: await h, phone: await p, cel, seen: w.seen };
  };
  it("los dos ven el mismo número y el puente no ve nada legible", async () => {
    const { host, phone, cel, seen } = await run();
    expect(host.code).toBe(phone.code); expect(host.code).toMatch(/^\d{3} \d{3}$/);
    expect(toB64(host.pub)).toBe(toB64(cel.pub)); expect(host.hello).toEqual({ name: "Mi celular", pair: "secreto-del-qr" });
    const all = Buffer.concat(seen.map((x) => Buffer.from(x)));
    for (const t of ["Mi celular", "secreto-del-qr", toB64(cel.pub)]) expect(all.includes(t)).toBe(false);
    expect(await phone.cipher.open(await host.cipher.seal({ d: "ñ🙂" }))).toEqual({ d: "ñ🙂" });
  });
  it("con otra clave de computadora, o para otra computadora, no hay conexión", async () => {
    await expect(run((await newPair()).pub)).rejects.toThrow();
    await expect(run(undefined, "otra")).rejects.toThrow();
  });
  it("un mensaje alterado, repetido, perdido o devuelto a quien lo envió no se acepta", async () => {
    const pair = async () => (await run());
    let s = await pair(); const m = await s.phone.cipher.seal({ t: "in" }); m[3] ^= 1; await expect(s.host.cipher.open(m)).rejects.toThrow();
    s = await pair(); const a = await s.phone.cipher.seal(1); await s.host.cipher.open(a); await expect(s.host.cipher.open(a)).rejects.toThrow();
    s = await pair(); await s.phone.cipher.seal(1); await expect(s.host.cipher.open(await s.phone.cipher.seal(2))).rejects.toThrow();
    s = await pair(); await expect(s.phone.cipher.open(await s.phone.cipher.seal(1))).rejects.toThrow();
  });
  it("rechaza claves que no son puntos de la curva", async () => {
    const w = wire(), h = hostHandshake(w.host, { hostId: "pc", me: await newPair() });
    w.phone.send(new Uint8Array(65).fill(4)); await expect(h).rejects.toThrow();
  });
  it("mantiene el orden aunque se envíe mucho de golpe", async () => {
    const k = crypto.getRandomValues(new Uint8Array(64)), a = await Cipher.make(k.slice(0, 32), k.slice(32)), b = await Cipher.make(k.slice(32), k.slice(0, 32));
    const all = await Promise.all(Array.from({ length: 300 }, (_, i) => a.seal(i)));
    expect(await Promise.all(all.map((x) => b.open(x)))).toEqual(Array.from({ length: 300 }, (_, i) => i));
  });
});

describe("control remoto a través del puente", () => {
  let relay: any, addr = "", remote: InstanceType<typeof Remote>, manager: InstanceType<typeof PtyManager>;
  const sent: any[] = [];
  beforeAll(async () => {
    relay = createRelay({ dist, limits: { attemptsPerMin: 1000 } }); addr = await listen(relay);
    manager = new PtyManager({ history: false });
    remote = new Remote({ manager, agents: new AgentManager(manager), broadcast: (o) => { sent.push(o); } });
    await remote.load();
    expect(remote.status()).toMatchObject({ enabled: false, state: "off" });
    await remote.enable("http://" + addr);
    await until(() => remote.status().state === "online");
  });
  afterAll(async () => { remote.stop(); manager.killAll(); await relay.close(); });

  const parse = (url: string) => { const q = new URLSearchParams(new URL(url).hash.slice(1)); return { h: q.get("h")!, k: q.get("k")!, p: q.get("p")! }; };
  async function phone(me: Pair, o: { h: string; k: string; p?: string }) {
    const ws = new WebSocket(`ws://${addr}/phone?host=${o.h}`), box = inbox(), got: any[] = []; let closed = false;
    ws.on("message", (d: Buffer) => box.push(new Uint8Array(d))); ws.on("close", () => { closed = true; box.end(new Error("cerrada")); }); ws.on("error", () => {});
    await new Promise((r) => ws.once("open", r));
    const s = await phoneHandshake({ send: (b) => ws.send(b), next: box.next }, { hostId: o.h, hostKey: fromB64(o.k), me, hello: { name: "Pixel\u202e\n de Ana", pair: o.p } });
    void (async () => { for (;;) got.push(await s.cipher.open(await box.next())); })().catch(() => {});
    return { got, code: s.code, say: async (m: unknown) => ws.send(await s.cipher.seal(m)), has: (t: string) => until(() => got.some((m) => m.t === t)), text: () => got.filter((m) => m.t === "out").map((m) => m.d).join(""), isClosed: () => closed, ws };
  }
  const paired = async () => {
    const me = await newPair(), q = parse((await remote.pair()).url), c = await phone(me, q);
    await until(() => remote.status().pending.length === 1);
    await remote.approve(remote.status().pending[0].id); await c.has("welcome");
    return { me, q, c, device: remote.status().devices.at(-1)! };
  };

  it("sin aprobación no se puede hacer nada; con ella se usa una terminal real", async () => {
    const me = await newPair(), q = parse((await remote.pair()).url), c = await phone(me, q);
    await c.has("pending"); await until(() => remote.status().pending.length === 1);
    const p = remote.status().pending[0];
    expect(p).toMatchObject({ name: "Pixel de Ana", code: c.code }); // sin caracteres que engañen al leerlo
    expect(sent.some((m) => m.action === "remote-request")).toBe(true);
    await c.say({ t: "new", cols: 40, rows: 20 }); await c.say({ t: "list" }); await new Promise((r) => setTimeout(r, 300));
    expect(manager.sessions.size).toBe(0); expect(c.got.map((m) => m.t)).toEqual(["pending"]);
    await remote.approve(p.id); await c.has("welcome");
    await c.say({ t: "new", cols: 41, rows: 20 }); await c.has("live");
    const id = c.got.find((m) => m.t === "screen").id;
    expect(manager.get(id)!.proc.cols).toBe(41);
    await c.say({ t: "in", id, d: "echo CEL-$((6*7))\r" }); await until(() => /CEL-42/.test(c.text()));
    await c.say({ t: "list" }); await c.has("terms"); expect(c.got.find((m) => m.t === "terms").items.map((t: any) => t.id)).toContain(id);
    // el mismo QR no sirve para otro celular
    const other = await phone(await newPair(), q); await other.has("denied");
    expect(other.got[0].reason).toBe("expired"); await until(other.isClosed);
    // y este entra solo la próxima vez, sin el secreto
    c.ws.close(); const again = await phone(me, { h: q.h, k: q.k }); await again.has("welcome"); again.ws.close();
  }, 20_000);

  it("quitar el acceso corta al momento y no deja volver", async () => {
    const { me, q, c, device } = await paired();
    await c.say({ t: "new", cols: 40, rows: 20 }); await c.has("live"); const id = c.got.find((m) => m.t === "screen").id;
    const done = remote.revoke(device.id); void c.say({ t: "in", id, d: "touch NO\r" }); await done;
    await c.has("denied"); await until(c.isClosed);
    const back = await phone(me, { h: q.h, k: q.k }); await back.has("denied"); expect(back.got[0].reason).toBe("unknown");
    expect(manager.get(id)!.buffer).not.toContain("touch NO");
    expect(JSON.parse(fs.readFileSync(path.join(HOME, "remote.json"), "utf8")).devices.some((d: any) => d.id === device.id)).toBe(false);
  }, 20_000);

  it("la terminal recupera el tamaño de la computadora al soltarla", async () => {
    manager.create("pc1", 120, 30); const { c } = await paired(), size = () => [manager.get("pc1")!.proc.cols, manager.get("pc1")!.proc.rows];
    await c.say({ t: "open", id: "pc1", cols: 40, rows: 20 }); await c.has("live"); await until(() => size()[0] === 40);
    remote.resizeFromDesktop("pc1", 100, 25); expect(size()).toEqual([40, 20]);
    c.ws.close(); await until(() => size()[0] === 100); expect(size()).toEqual([100, 25]);
  }, 20_000);

  it("mensajes hostiles cortan solo a quien los manda", async () => {
    for (const bad of [{ t: "raro" }, null, { t: "open", id: "pc1", cols: 1e9, rows: 1 }, { t: "in", id: "x", d: 5 }]) { const { c } = await paired(); await c.say(bad); await until(c.isClosed); }
    const { c } = await paired(); c.ws.send(crypto.randomBytes(80)); await until(c.isClosed);
    const raw = new WebSocket(`ws://${addr}/phone?host=${remote.status().hostId}`); raw.on("error", () => {}); let shut = false; raw.on("close", () => { shut = true; }); await new Promise((r) => raw.once("open", r)); raw.send(crypto.randomBytes(200)); await until(() => shut);
    expect(remote.status().state).toBe("online"); expect(manager.get("pc1")).toBeTruthy();
  }, 30_000);

  it("la identidad se guarda cifrada, no se ve desde la interfaz y sobrevive a reiniciar", async () => {
    const secrets = fs.readFileSync(path.join(HOME, "secrets.json"), "utf8"); expect(JSON.parse(secrets).remote_identity).toMatch(/^enc2:/);
    const { secretNames, setSecret } = await import("./integrations.js");
    expect(await secretNames()).not.toContain("remote_identity"); await expect(setSecret("remote_identity", "x")).rejects.toThrow(/no permitida/);
    const id = remote.status().hostId; remote.stop();
    remote = new Remote({ manager, agents: new AgentManager(manager), broadcast: () => {} }); await remote.load();
    await until(() => remote.status().state === "online"); expect(remote.status().hostId).toBe(id);
  });

  it("si el puente se cae, vuelve a conectarse solo", async () => {
    const port = Number(addr.split(":")[1]); await relay.close(); await until(() => remote.status().state === "error");
    relay = createRelay({ dist }); await new Promise<void>((r) => relay.server.listen(port, "127.0.0.1", () => r()));
    await until(() => remote.status().state === "online", 15_000);
  }, 20_000);
});

describe("puente", () => {
  let relay: any, addr = "";
  beforeAll(async () => { relay = createRelay({ dist, limits: { helloMs: 400 } }); addr = await listen(relay); });
  afterAll(() => relay.close());
  const host = async (at: string, sign: (n: string, key: crypto.KeyObject) => string) => {
    const k = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }), ws = new WebSocket(`ws://${at}/host`);
    const closed = new Promise<number>((r) => ws.on("close", (c) => r(c))); const ready = new Promise<number>((r) => ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.t === "ready") r(0); else if (m.t === "challenge") { const t = sign(m.n, k.privateKey); if (t) ws.send(JSON.stringify({ t: "hello", pub: k.publicKey.export({ format: "der", type: "spki" }).toString("base64url"), sig: t })); } }));
    const r = await Promise.race([closed, ready]); ws.close(); return r;
  };
  const sign = (text: string, key: crypto.KeyObject) => crypto.sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  it("exige que la computadora demuestre su identidad, para este puente y esta conexión", async () => {
    expect(await host(addr, (n, k) => sign(`celyn-relay-v1|${addr}|${n}`, k))).toBe(0);
    expect(await host(addr, (n, k) => sign(`celyn-relay-v1|otro.puente|${n}`, k))).toBe(4401);
    expect(await host(addr, (_n, k) => sign(`celyn-relay-v1|${addr}|viejo`, k))).toBe(4401);
    expect(await host(addr, () => "")).toBe(4401);
  });
  it("puede limitarse a las computadoras autorizadas", async () => {
    const r = createRelay({ dist, allow: ["otra"] }), at = await listen(r);
    expect(await host(at, (n, k) => sign(`celyn-relay-v1|${at}|${n}`, k))).toBe(4403); await r.close();
  });
  it("solo sirve la página del celular, sin salir de su carpeta, y rechaza otras webs", async () => {
    const get = (p: string) => new Promise<string>((res) => { const [h, port] = addr.split(":"), s = net.connect(Number(port), h); let o = ""; s.on("data", (d) => (o += d)); s.on("close", () => res(o)); s.write(`GET ${p} HTTP/1.1\r\nHost: ${addr}\r\nConnection: close\r\n\r\n`); });
    expect(await get("/")).toMatch(/200 OK[\s\S]*frame-ancestors 'none'[\s\S]*celular/); expect(await get("/assets/a.js")).toMatch(/200 OK/);
    for (const p of ["/index.html", "/assets/../index.html", "/assets/%2e%2e/index.html", "/assets/..%2findex.html", "/api/info", "/%"]) expect(await get(p)).not.toMatch(/PRIVADO|200 OK/);
    const code = await new Promise((r) => { const w = new WebSocket(`ws://${addr}/phone?host=x`, { origin: "https://mala.example" }); w.on("unexpected-response", (_q, s) => r(s.statusCode)); w.on("open", () => r("abierta")); w.on("error", () => {}); });
    expect(code).toBe(403);
  });
  it("la dirección del puente debe ser https", () => {
    expect(relayUrl("https://puente.ejemplo.com/")).toBe("https://puente.ejemplo.com");
    for (const u of ["http://puente.ejemplo.com", "ftp://x", "https://a:b@x.com", "https://x.com/ruta", "nada", ""]) expect(() => relayUrl(u)).toThrow();
  });
});
