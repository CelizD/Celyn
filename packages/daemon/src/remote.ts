// Control desde el celular a través del puente (F07, alfa). Apagado hasta que el dueño lo activa.
// La computadora abre una conexión saliente: no se abre ningún puerto. Cada celular se aprueba aquí una vez y se le puede quitar el acceso.
// Un celular solo puede usar los mensajes de `onMessage` (terminales); no llega a la API del daemon.
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { envv } from "./env.js";
import { atomicPrivateWrite, locked, readJsonFile } from "./atomic.js";
import { audit } from "./audit.js";
import { internalSecret, setInternalSecret } from "./integrations.js";
import { KERN_HOME, listLayouts, loadLayout } from "./layouts.js";
import { InputError, RateLimit } from "./limits.js";
import type { AgentManager } from "./agents.js";
import type { PtyEvent, PtyManager } from "./pty.js";
import { exportPriv, fromB64, hostHandshake, importPriv, inbox, newPair, toB64, type Cipher, type Pair } from "./remotecrypto.js";

/** Dirección del puente de Celyn. Vacía mientras no haya servidor publicado: se pide al activar */
const DEFAULT_RELAY = "";
const FILE = () => path.join(KERN_HOME, "remote.json");
const PAIR_MS = 5 * 60_000, APPROVE_MS = 2 * 60_000, HELLO_MS = 15_000, SLOW = 4 * 1024 * 1024, CHUNK = 32 * 1024, MAX_DEVICES = 20;

interface Device { id: string; pub: string; name: string; created: number; seen: number }
interface State { enabled: boolean; relay: string; devices: Device[] }
interface Identity { id: string; spki: string; sign: crypto.KeyObject; box: Pair }
interface Channel {
  c: number; box: ReturnType<typeof inbox>; cipher?: Cipher; device?: Device; queued: number;
  view?: { id: string; cols: number; rows: number; off(): void }; closed: boolean;
}
interface Pending { id: string; name: string; code: string; pub: string; ch: Channel; timer: NodeJS.Timeout }

export function relayUrl(v: unknown): string {
  let u: URL;
  try { u = new URL(String(v).trim()); } catch { throw new InputError(400, "La dirección del puente no es válida"); }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new InputError(400, "El puente debe usar https://");
  if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) throw new InputError(400, "Escribe solo la dirección del puente, por ejemplo https://puente.ejemplo.com");
  return u.origin;
}
const cleanName = (s: string) => s.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 40) || "Celular";
const dim = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 500;

export class Remote {
  private st: State = { enabled: false, relay: "", devices: [] };
  private me?: Identity;
  private ws?: WebSocket;
  private channels = new Map<number, Channel>();
  private pending = new Map<string, Pending>();
  private pairing?: { hash: Buffer; expires: number };
  private state: "off" | "connecting" | "online" | "error" = "off";
  private error = "";
  private retry = 0;
  private timer?: NodeJS.Timeout;
  private titles = { at: 0, map: new Map<string, string>() };
  /** terminales que se están viendo en un celular → tamaño que tenían (o que pide la pantalla de la computadora) */
  private held = new Map<string, { cols: number; rows: number; n: number }>();

  constructor(private d: { manager: PtyManager; agents: AgentManager; broadcast(o: unknown): void }) {}

  async load() {
    const s = await readJsonFile<Partial<State>>(FILE(), {});
    this.st = {
      enabled: s.enabled === true, relay: typeof s.relay === "string" ? s.relay : "",
      devices: (Array.isArray(s.devices) ? s.devices : []).filter((x) => x && [x.id, x.pub, x.name].every((v) => typeof v === "string")),
    };
    if (this.st.enabled) await this.start().catch((e) => { this.state = "error"; this.error = (e as Error).message; });
  }
  private save() { const text = JSON.stringify(this.st, null, 2); return locked(FILE(), () => atomicPrivateWrite(FILE(), text)); }

  status() {
    const on = new Set([...this.channels.values()].map((c) => c.device?.id));
    return {
      enabled: this.st.enabled, relay: this.st.relay || envv("RELAY_URL") || DEFAULT_RELAY, state: this.state, error: this.error, hostId: this.me?.id ?? "",
      devices: this.st.devices.map(({ id, name, created, seen }) => ({ id, name, created, seen, online: on.has(id) })),
      pending: [...this.pending.values()].map(({ id, name, code }) => ({ id, name, code })),
    };
  }

  /** Las claves privadas van en la bóveda. Con la bóveda bloqueada no se crean otras: los celulares dejarían de reconocer esta computadora */
  private async identity(): Promise<Identity> {
    if (this.me) return this.me;
    let raw = await internalSecret("remote_identity");
    if (!raw) {
      const sign = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }), box = await newPair(true);
      raw = JSON.stringify({ sign: sign.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"), box: toB64(await exportPriv(box)), boxPub: toB64(box.pub) });
      await setInternalSecret("remote_identity", raw);
    }
    const j = JSON.parse(raw);
    const sign = crypto.createPrivateKey({ key: Buffer.from(j.sign, "base64url"), format: "der", type: "pkcs8" });
    const spki = crypto.createPublicKey(sign).export({ format: "der", type: "spki" });
    return this.me = { sign, spki: spki.toString("base64url"), id: crypto.createHash("sha256").update(spki).digest("base64url"), box: { priv: await importPriv(fromB64(j.box)), pub: fromB64(j.boxPub) } };
  }

  async enable(relay?: unknown) {
    const url = relayUrl(relay || this.st.relay || envv("RELAY_URL") || DEFAULT_RELAY);
    await this.identity();
    this.stop();
    this.st.relay = url; this.st.enabled = true;
    await this.save();
    audit("remote.enable", { relay: url });
    await this.start();
  }
  async disable() { this.stop(); this.st.enabled = false; await this.save(); audit("remote.disable"); }
  stop() {
    clearTimeout(this.timer); this.pairing = undefined;
    const ws = this.ws; this.ws = undefined;
    for (const c of [...this.channels.values()]) this.drop(c, false);
    ws?.close(); this.state = "off"; this.error = "";
  }

  private async start() {
    const me = await this.identity(), url = relayUrl(this.st.relay);
    this.state = "connecting";
    const ws = this.ws = new WebSocket(url.replace(/^http/, "ws") + "/host", { maxPayload: 1024 * 1024, perMessageDeflate: false, handshakeTimeout: 15_000 });
    let alive = Date.now();
    const watch = setInterval(() => { if (Date.now() - alive > 80_000) ws.terminate(); }, 20_000); // el puente saluda cada 25 s: sin noticias, la red se ha caído
    ws.on("ping", () => { alive = Date.now(); });
    ws.on("message", (raw: Buffer, binary) => {
      alive = Date.now();
      if (this.ws !== ws) return;
      if (binary) { if (raw.length > 4) this.channels.get(raw.readUInt32BE(0))?.box.push(new Uint8Array(raw.subarray(4))); return; }
      let m: any; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === "challenge" && typeof m.n === "string" && m.n.length <= 128) {
        const sig = crypto.sign("sha256", Buffer.from(`celyn-relay-v1|${new URL(url).host}|${m.n}`), { key: me.sign, dsaEncoding: "ieee-p1363" });
        ws.send(JSON.stringify({ t: "hello", pub: me.spki, sig: sig.toString("base64url") }));
      } else if (m.t === "ready") { this.state = "online"; this.error = ""; this.retry = 0; }
      else if (m.t === "open" && Number.isInteger(m.c) && !this.channels.has(m.c) && this.channels.size < 16) void this.serve(m.c);
      else if (m.t === "close") { const c = this.channels.get(m.c); if (c) this.drop(c, false); }
    });
    ws.on("error", (e) => { if (this.ws === ws) this.error = "No se pudo conectar con el puente: " + e.message; });
    ws.on("close", (code, reason) => {
      clearInterval(watch);
      if (this.ws !== ws) return;
      for (const c of [...this.channels.values()]) this.drop(c, false);
      if (code >= 4000) this.error = code === 4403 ? "El puente no ha autorizado esta computadora" : code === 4409 ? "Otra copia de Celyn está usando la identidad de esta computadora" : `El puente cerró la conexión: ${reason.toString().slice(0, 100)}`;
      this.state = "error"; this.error ||= "Sin conexión con el puente";
      const wait = code === 4403 || code === 4409 ? 60_000 : Math.min(60_000, 1000 * 2 ** this.retry++);
      this.timer = setTimeout(() => { void this.start().catch((e) => { this.state = "error"; this.error = (e as Error).message; }); }, wait * (0.75 + Math.random() / 2));
      this.timer.unref?.();
    });
  }

  // ---------- emparejar ----------
  async pair() {
    if (this.state !== "online") throw new InputError(409, "Todavía no hay conexión con el puente");
    const me = await this.identity(), secret = crypto.randomBytes(32);
    this.pairing = { hash: crypto.createHash("sha256").update(secret.toString("base64url")).digest(), expires: Date.now() + PAIR_MS };
    audit("remote.pair");
    // va detrás de «#»: el navegador no se lo manda al puente
    return { url: `${this.st.relay}/#h=${me.id}&k=${toB64(me.box.pub)}&p=${secret.toString("base64url")}&n=${encodeURIComponent(os.hostname().slice(0, 30))}`, expires: this.pairing.expires };
  }
  private usePairing(secret?: string) {
    const p = this.pairing;
    if (!p || !secret || p.expires < Date.now() || !crypto.timingSafeEqual(p.hash, crypto.createHash("sha256").update(secret).digest())) return false;
    this.pairing = undefined;
    return true;
  }
  async approve(id: string) {
    const p = this.pending.get(id);
    if (!p) throw new InputError(404, "Esa solicitud ya no está disponible");
    if (this.st.devices.length >= MAX_DEVICES) throw new InputError(429, "Límite de celulares: quita alguno antes");
    this.pending.delete(id); clearTimeout(p.timer);
    const dev: Device = { id: crypto.randomUUID(), pub: p.pub, name: p.name, created: Date.now(), seen: Date.now() };
    this.st.devices.push(dev);
    await this.save();
    audit("remote.approve", { device: dev.id, name: dev.name });
    this.welcome(p.ch, dev);
  }
  reject(id: string) {
    const p = this.pending.get(id);
    if (!p) throw new InputError(404, "Esa solicitud ya no está disponible");
    audit("remote.reject", { name: p.name });
    void this.deny(p.ch, "rejected");
  }
  async revoke(id: string) {
    const dev = this.st.devices.find((x) => x.id === id);
    if (!dev) throw new InputError(404, "Ese celular ya no está en la lista");
    this.st.devices = this.st.devices.filter((x) => x !== dev);
    for (const c of [...this.channels.values()]) if (c.device === dev) { c.device = undefined; void this.deny(c, "unknown"); } // sin permiso desde ya, aunque el aviso tarde
    await this.save();
    audit("remote.revoke", { device: id, name: dev.name });
  }

  // ---------- un celular conectado ----------
  private raw(ch: Channel, b: Uint8Array) {
    const ws = this.ws;
    if (ch.closed || !ws || ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > SLOW) return this.drop(ch);
    const f = Buffer.alloc(4 + b.length); f.writeUInt32BE(ch.c); f.set(b, 4); ws.send(f);
  }
  private async say(ch: Channel, o: unknown) {
    if (!ch.cipher || ch.closed) return;
    if (ch.queued > 2000) return this.drop(ch);
    ch.queued++;
    try { this.raw(ch, await ch.cipher.seal(o)); } finally { ch.queued--; }
  }
  private async deny(ch: Channel, reason: string) { this.detach(ch); await this.say(ch, { t: "denied", reason }).catch(() => {}); this.drop(ch); }
  private drop(ch: Channel, tell = true) {
    if (ch.closed) return;
    ch.closed = true;
    this.detach(ch); this.channels.delete(ch.c); ch.box.end(new Error("Conexión cerrada"));
    for (const p of [...this.pending.values()]) if (p.ch === ch) { clearTimeout(p.timer); this.pending.delete(p.id); }
    if (tell && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: "close", c: ch.c }));
  }

  private async serve(c: number) {
    const ch: Channel = { c, box: inbox(), queued: 0, closed: false };
    this.channels.set(c, ch);
    const timer = setTimeout(() => this.drop(ch), HELLO_MS);
    try {
      const me = await this.identity();
      const s = await hostHandshake({ send: (b) => this.raw(ch, b), next: ch.box.next }, { hostId: me.id, me: me.box });
      clearTimeout(timer);
      ch.cipher = s.cipher;
      const pub = toB64(s.pub), name = cleanName(s.hello.name), known = this.st.devices.find((x) => x.pub === pub);
      const invited = this.usePairing(s.hello.pair);
      if (known) this.welcome(ch, known);
      else if (invited) {
        const id = crypto.randomUUID();
        this.pending.set(id, { id, name, code: s.code, pub, ch, timer: setTimeout(() => void this.deny(ch, "timeout"), APPROVE_MS) });
        audit("remote.request", { name });
        void this.say(ch, { t: "pending" });
        this.d.broadcast({ type: "command", action: "remote-request" });
      } else { audit("remote.denied", { name }); return void this.deny(ch, s.hello.pair ? "expired" : "unknown"); }
      const rate = new RateLimit(100);
      for (;;) {
        const m = await s.cipher.open(await ch.box.next());
        if (!rate.take()) throw new Error("Demasiados mensajes");
        if (ch.device) await this.onMessage(ch, m); // antes de aprobarlo no se atiende nada
      }
    } catch { clearTimeout(timer); this.drop(ch); } // mensaje alterado, mal formado o conexión cerrada
  }
  private welcome(ch: Channel, dev: Device) {
    if (Date.now() - dev.seen > 10 * 60_000) this.d.broadcast({ type: "command", action: "toast", text: `«${dev.name}» se ha conectado desde el celular` });
    ch.device = dev; dev.seen = Date.now();
    this.save().catch(() => {});
    audit("remote.connect", { device: dev.id, name: dev.name });
    void this.say(ch, { t: "welcome" });
  }

  private async names() {
    if (Date.now() - this.titles.at < 5000) return this.titles.map;
    const map = new Map<string, string>();
    for (const n of await listLayouts()) {
      const l: any = await loadLayout(n).catch(() => null);
      for (const p of Array.isArray(l?.panels) ? l.panels : []) if (p?.type === "terminal" && typeof p.id === "string" && typeof p.title === "string") map.set(p.id, p.title);
    }
    this.titles = { at: Date.now(), map };
    return map;
  }
  private async terminals() {
    const names = await this.names();
    return [...this.d.manager.sessions.values()].filter((s) => !s.exited).map((s) => {
      const a = this.d.agents.agents.get(s.id);
      return { id: s.id, title: (a?.name ?? names.get(s.id) ?? names.get(s.id.replace(/-t\d+$/, "")) ?? "terminal").slice(0, 80), cwd: s.cwd.slice(-80), ...(a ? { agent: this.d.agents.status(s.id) } : {}) };
    });
  }

  private async onMessage(ch: Channel, m: any) {
    const M = this.d.manager;
    switch (m?.t) {
      case "ping": return void this.say(ch, { t: "pong" });
      case "list": return void this.say(ch, { t: "terms", items: await this.terminals() });
      case "open": {
        if (!dim(m.cols) || !dim(m.rows) || typeof m.id !== "string") throw new Error("Mensaje inválido");
        this.detach(ch);
        if (!this.attach(ch, m.id, m.cols, m.rows)) void this.say(ch, { t: "gone", id: m.id });
        return;
      }
      case "new": {
        if (!dim(m.cols) || !dim(m.rows)) throw new Error("Mensaje inválido");
        const id = "cel-" + crypto.randomBytes(5).toString("hex");
        try { M.create(id, m.cols, m.rows, "~"); } catch (e) { return void this.say(ch, { t: "error", text: String((e as Error).message).slice(0, 200) }); }
        audit("remote.terminal", { id, device: ch.device?.id });
        this.titles.map.set(id, "celular");
        this.detach(ch); this.attach(ch, id, m.cols, m.rows);
        this.d.broadcast({ type: "command", action: "remote-terminal", id });
        return;
      }
      case "size": {
        if (!dim(m.cols) || !dim(m.rows)) throw new Error("Mensaje inválido");
        if (ch.view) { ch.view.cols = m.cols; ch.view.rows = m.rows; M.resize(ch.view.id, m.cols, m.rows); }
        return;
      }
      case "in": {
        if (typeof m.d !== "string" || m.d.length > 64 * 1024) throw new Error("Mensaje inválido");
        if (ch.view && m.id === ch.view.id) M.write(ch.view.id, m.d);
        return;
      }
      case "kill": if (typeof m.id === "string" && M.get(m.id)) { audit("remote.kill", { id: m.id, device: ch.device?.id }); M.kill(m.id); } return;
      default: throw new Error("Mensaje desconocido");
    }
  }

  private attach(ch: Channel, id: string, cols: number, rows: number) {
    const s = this.d.manager.get(id);
    if (!s || s.exited) return false;
    let buf = "", t: NodeJS.Timeout | undefined;
    const flush = () => { clearTimeout(t); t = undefined; const d = buf; buf = ""; this.chunks(ch, id, d); };
    const l = (ev: PtyEvent) => {
      if (ev.type === "output") { buf += ev.data; if (buf.length > CHUNK) flush(); else t ??= setTimeout(flush, 15); } // agrupa ráfagas
      else if (ev.type === "exit") { flush(); void this.say(ch, { t: "exit", id }); this.detach(ch); }
    };
    s.listeners.add(l);
    ch.view = { id, cols, rows, off: () => { clearTimeout(t); s.listeners.delete(l); } };
    const h = this.held.get(id);
    if (h) h.n++; else this.held.set(id, { cols: s.proc.cols, rows: s.proc.rows, n: 1 });
    void this.say(ch, { t: "screen", id });
    this.chunks(ch, id, s.buffer);
    void this.say(ch, { t: "live", id }); // a partir de aquí el celular ya puede escribir
    this.d.manager.resize(id, cols, rows);
    return true;
  }
  private chunks(ch: Channel, id: string, d: string) {
    for (let i = 0; i < d.length;) {
      let n = Math.min(d.length, i + CHUNK); const c = d.charCodeAt(n - 1);
      if (n < d.length && c >= 0xd800 && c < 0xdc00) n--; // no partir un emoji
      void this.say(ch, { t: "out", id, d: d.slice(i, n) }); i = n;
    }
  }
  /** Al dejar de verla en el celular, la terminal recupera el tamaño de la computadora */
  private detach(ch: Channel) {
    const v = ch.view; if (!v) return;
    ch.view = undefined; v.off();
    const h = this.held.get(v.id);
    if (h && --h.n <= 0) { this.held.delete(v.id); this.d.manager.resize(v.id, h.cols, h.rows); }
  }
  /** La computadora pide un tamaño: si la terminal se ve en un celular, se aplica cuando la suelte */
  resizeFromDesktop(id: string, cols: number, rows: number) {
    const h = this.held.get(id);
    if (h) { h.cols = cols; h.rows = rows; } else this.d.manager.resize(id, cols, rows);
  }
}
