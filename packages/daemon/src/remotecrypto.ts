// Cifrado entre la computadora y el celular a través del puente (F07, alfa). Lo usan el daemon y la página del celular:
// solo WebCrypto, sin dependencias. El puente ve bytes opacos; si altera, repite, quita o reordena algo, el descifrado falla y se corta.
//
//   celular → e_c                                            (efímera del celular)
//   compu   → e_h                                            (efímera de la computadora)
//   K1 = HKDF(DH(e_c,e_h) || DH(e_c,S_h), transcripción)      S_h: clave fija de la computadora, viene en el QR
//   celular → K1{ S_c, nombre, secreto del QR }               S_c: clave fija del celular; su privada no se puede exportar
//   K2 = HKDF(… || DH(S_c,e_h), transcripción || mensaje)     solo la obtiene quien tiene la privada de S_c
//   celular → K2{ hi }    y desde aquí todo va con K2
const subtle = globalThis.crypto.subtle;
type Key = Awaited<ReturnType<typeof subtle.importKey>>;
export interface Pair { priv: Key; pub: Uint8Array }
export interface Hello { name: string; pair?: string }

const EC = { name: "ECDH", namedCurve: "P-256" } as const;
const PROTO = "celyn-remote-v1";
const te = new TextEncoder(), td = new TextDecoder("utf-8", { fatal: true });
const src = (b: Uint8Array) => b as unknown as ArrayBuffer; // los tipos de WebCrypto no aceptan Uint8Array<ArrayBufferLike>

export const toB64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const fromB64 = (s: string) => { if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("base64url inválido"); return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)); };
const join = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
export const sha256 = async (b: Uint8Array) => new Uint8Array(await subtle.digest("SHA-256", src(b)));

export async function newPair(extractable = false): Promise<Pair> {
  const k = await subtle.generateKey(EC, extractable, ["deriveBits"]);
  return { priv: k.privateKey, pub: new Uint8Array(await subtle.exportKey("raw", k.publicKey)) };
}
export const exportPriv = async (p: Pair) => new Uint8Array(await subtle.exportKey("pkcs8", p.priv));
export const importPriv = (pkcs8: Uint8Array) => subtle.importKey("pkcs8", src(pkcs8), EC, false, ["deriveBits"]);
/** importKey rechaza los puntos que no son de la curva */
async function dh(priv: Key, pub: Uint8Array) {
  if (pub.length !== 65) throw new Error("Clave pública inválida");
  const key = await subtle.importKey("raw", src(pub), EC, false, []);
  return new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: key }, priv, 256));
}
async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, bytes: number) {
  const k = await subtle.importKey("raw", src(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: src(salt), info: src(te.encode(info)) }, k, bytes * 8));
}

/** AES-256-GCM con un contador por sentido: el nonce no se repite y un mensaje repetido o fuera de orden no descifra */
export class Cipher {
  private sent = 0; private got = 0;
  private out: Promise<unknown> = Promise.resolve(); private in: Promise<unknown> = Promise.resolve();
  private constructor(private s: Key, private r: Key) {}
  static async make(send: Uint8Array, recv: Uint8Array) {
    const k = (b: Uint8Array, use: "encrypt" | "decrypt") => subtle.importKey("raw", src(b), "AES-GCM", false, [use]);
    return new Cipher(await k(send, "encrypt"), await k(recv, "decrypt"));
  }
  private iv(n: number) { const b = new Uint8Array(12); new DataView(b.buffer).setBigUint64(4, BigInt(n)); return src(b); }
  seal(v: unknown): Promise<Uint8Array> {
    const data = te.encode(JSON.stringify(v)), n = this.sent++;
    const p = this.out.then(async () => new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: this.iv(n) }, this.s, src(data))));
    this.out = p.catch(() => {});
    return p;
  }
  open(b: Uint8Array): Promise<any> {
    const n = this.got++;
    const p = this.in.then(async () => JSON.parse(td.decode(await subtle.decrypt({ name: "AES-GCM", iv: this.iv(n) }, this.r, src(b)))));
    this.in = p.catch(() => {});
    return p;
  }
}

const first = async (ee: Uint8Array, es: Uint8Array, hostId: string, ec: Uint8Array, eh: Uint8Array, sh: Uint8Array) => {
  const th = await sha256(join(te.encode(`${PROTO}|${hostId}|`), ec, eh, sh));
  return { th, k: await hkdf(join(ee, es), th, PROTO + " 1", 64) };
};
const second = async (ee: Uint8Array, es: Uint8Array, se: Uint8Array, th: Uint8Array, m3: Uint8Array) => {
  const k = await hkdf(join(ee, es, se), await sha256(join(th, m3)), PROTO + " 2", 68);
  const code = String(new DataView(k.buffer, 64).getUint32(0) % 1_000_000).padStart(6, "0");
  return { k, code: code.slice(0, 3) + " " + code.slice(3) };
};
export interface Session { cipher: Cipher; /** el mismo en las dos pantallas si nadie se ha metido en medio */ code: string }

/** Lado del celular. `send` manda bytes al puente; `next` espera el siguiente mensaje */
export async function phoneHandshake(io: { send(b: Uint8Array): void; next(): Promise<Uint8Array> }, o: { hostId: string; hostKey: Uint8Array; me: Pair; hello: Hello }): Promise<Session> {
  const e = await newPair();
  io.send(e.pub);
  const eh = await io.next();
  const ee = await dh(e.priv, eh), es = await dh(e.priv, o.hostKey);
  const { th, k } = await first(ee, es, o.hostId, e.pub, eh, o.hostKey);
  const c1 = await Cipher.make(k.slice(0, 32), k.slice(32));
  const m3 = await c1.seal({ s: toB64(o.me.pub), ...o.hello });
  io.send(m3);
  const r = await second(ee, es, await dh(o.me.priv, eh), th, m3);
  const cipher = await Cipher.make(r.k.slice(0, 32), r.k.slice(32, 64));
  io.send(await cipher.seal({ t: "hi" }));
  return { cipher, code: r.code };
}

/** Lado de la computadora. Cuando termina, quien está al otro lado ha demostrado tener la privada de `pub` */
export async function hostHandshake(io: { send(b: Uint8Array): void; next(): Promise<Uint8Array> }, o: { hostId: string; me: Pair }): Promise<Session & { pub: Uint8Array; hello: Hello }> {
  const ec = await io.next();
  const e = await newPair();
  const ee = await dh(e.priv, ec), es = await dh(o.me.priv, ec);
  io.send(e.pub);
  const { th, k } = await first(ee, es, o.hostId, ec, e.pub, o.me.pub);
  const c1 = await Cipher.make(k.slice(32), k.slice(0, 32));
  const m3 = await io.next();
  const h = await c1.open(m3);
  if (typeof h?.s !== "string" || typeof h.name !== "string" || (h.pair !== undefined && typeof h.pair !== "string")) throw new Error("Saludo inválido");
  const pub = fromB64(h.s);
  const r = await second(ee, es, await dh(e.priv, pub), th, m3);
  const cipher = await Cipher.make(r.k.slice(32, 64), r.k.slice(0, 32));
  if ((await cipher.open(await io.next()))?.t !== "hi") throw new Error("Saludo inválido");
  return { cipher, code: r.code, pub, hello: { name: h.name, pair: h.pair } };
}

/** Cola de mensajes entrantes para el saludo y después */
export function inbox() {
  const ready: Uint8Array[] = []; let wait: { res(b: Uint8Array): void; rej(e: Error): void } | null = null, dead: Error | null = null;
  return {
    push(b: Uint8Array) { if (wait) { const w = wait; wait = null; w.res(b); } else if (ready.length < 64) ready.push(b); else this.end(new Error("Demasiados mensajes")); },
    next: () => ready.length ? Promise.resolve(ready.shift()!) : dead ? Promise.reject(dead) : new Promise<Uint8Array>((res, rej) => { wait = { res, rej }; }),
    end(e: Error) { if (dead) return; dead = e; wait?.rej(e); wait = null; },
  };
}
