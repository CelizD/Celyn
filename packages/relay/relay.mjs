// Puente de Celyn (F07, alfa). La computadora y el celular se conectan aquí y el puente pasa los bytes de uno a otro.
// No puede leerlos (van cifrados entre los dos), no los guarda y no los registra. Pensado para ir detrás de Caddy, que pone el HTTPS.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf", ".json": "application/json" };
export const DEFAULTS = {
  frame: 512 * 1024, // mensaje más grande
  buffer: 4 * 1024 * 1024, // sin entregar a un celular lento antes de cortarlo
  phonesPerHost: 8, socketsPerIp: 40, attemptsPerMin: 120, hosts: 2000,
  rate: 2 * 1024 * 1024, burst: 16 * 1024 * 1024, // bytes por segundo y conexión
  helloMs: 10_000, pingMs: 25_000,
};
/** Código de una computadora: la huella de su clave pública. Nadie puede ocupar el de otra sin su clave privada */
export const hostIdOf = (spki) => crypto.createHash("sha256").update(spki).digest("base64url");

/**
 * dist: interfaz compilada (remote.html y assets). allow: códigos de computadora admitidos (vacío = cualquiera).
 * trustProxy: usar X-Forwarded-For; solo si delante hay un proxy propio que lo reescribe.
 */
export function createRelay({ dist, allow = [], trustProxy = false, limits = {}, log = () => {} }) {
  const L = { ...DEFAULTS, ...limits };
  const hosts = new Map(); // código → { ws, phones: Map<canal, ws>, next }
  const perIp = new Map(), attempts = new Map();
  const ipOf = (req) => (trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",").pop().trim()) || req.socket.remoteAddress || "";
  const short = (id) => id.slice(0, 8);

  const assets = path.join(dist, "assets") + path.sep;
  const server = http.createServer((req, res) => {
    const host = String(req.headers.host ?? "");
    const headers = {
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
      "strict-transport-security": "max-age=31536000", "cross-origin-opener-policy": "same-origin",
      "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'${/^[\w.:[\]-]+$/.test(host) ? ` wss://${host}` : ""}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    };
    const end = (code, body, extra = {}) => { res.writeHead(code, { ...headers, "content-type": "text/plain; charset=utf-8", ...extra }); res.end(req.method === "HEAD" ? undefined : body); };
    if (req.method !== "GET" && req.method !== "HEAD") return end(405, "Método no permitido");
    let p; try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return end(400, "Dirección no válida"); }
    if (p === "/healthz") return end(200, "ok", { "cache-control": "no-store" });
    const file = p === "/" ? path.join(dist, "remote.html") : p === "/favicon.svg" ? path.join(dist, "favicon.svg") : p.startsWith("/assets/") ? path.join(dist, p) : "";
    if (!file || (p.startsWith("/assets/") && !file.startsWith(assets))) return end(404, "No existe");
    fs.readFile(file, (e, data) => e ? end(404, "No existe") : end(200, data, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": p === "/" ? "no-store" : "public, max-age=31536000, immutable" }));
  });
  server.headersTimeout = 10_000; server.requestTimeout = 15_000; server.keepAliveTimeout = 5_000;

  const wss = new WebSocketServer({ noServer: true, maxPayload: L.frame, perMessageDeflate: false });
  const refuse = (socket, code) => { socket.write(`HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy(); };
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    const ip = ipOf(req);
    let u; try { u = new URL(req.url, "http://x"); } catch { return refuse(socket, 400); }
    const now = Date.now(), a = attempts.get(ip);
    if (!a || now - a.t > 60_000) attempts.set(ip, { t: now, n: 1 }); else if (++a.n > L.attemptsPerMin) return refuse(socket, 429);
    if ((perIp.get(ip) ?? 0) >= L.socketsPerIp) return refuse(socket, 429);
    // otra web no puede usar el navegador del celular para conectarse (los programas no mandan Origin)
    if (req.headers.origin) { let same = false; try { same = new URL(req.headers.origin).host === req.headers.host; } catch {} if (!same) return refuse(socket, 403); }
    const kind = u.pathname === "/host" ? onHost : u.pathname === "/phone" ? onPhone : null;
    if (!kind) return refuse(socket, 404);
    wss.handleUpgrade(req, socket, head, (ws) => {
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
      ws.once("close", () => { const n = perIp.get(ip) - 1; if (n > 0) perIp.set(ip, n); else perIp.delete(ip); });
      ws.on("error", () => {});
      ws.alive = true; ws.on("pong", () => { ws.alive = true; });
      ws.budget = L.burst; ws.last = now;
      kind(ws, req, u);
    });
  });
  /** Quien manda más de la cuenta espera; no se pierde nada */
  const spend = (ws, n) => {
    const t = Date.now();
    ws.budget = Math.min(L.burst, ws.budget + (t - ws.last) * L.rate / 1000) - n; ws.last = t;
    if (ws.budget < 0 && !ws.isPaused) { ws.pause(); setTimeout(() => ws.resume(), Math.min(10_000, -ws.budget / L.rate * 1000)); }
  };

  function onHost(ws, req) {
    const nonce = crypto.randomBytes(32).toString("base64url");
    const timer = setTimeout(() => ws.close(4401, "Sin identificar"), L.helloMs);
    ws.once("close", () => clearTimeout(timer));
    ws.send(JSON.stringify({ t: "challenge", n: nonce }));
    ws.once("message", (raw, binary) => {
      clearTimeout(timer);
      let id;
      try {
        if (binary) throw 0;
        const m = JSON.parse(raw.toString()), spki = Buffer.from(m.pub, "base64url");
        const key = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
        if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails.namedCurve !== "prime256v1") throw 0;
        // la firma nombra a este puente: otro no puede reutilizarla aquí
        if (!crypto.verify("sha256", Buffer.from(`celyn-relay-v1|${req.headers.host}|${nonce}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(m.sig, "base64url"))) throw 0;
        id = hostIdOf(spki);
      } catch { return ws.close(4401, "Identificación inválida"); }
      if (allow.length && !allow.includes(id)) { log("rechazada", short(id)); return ws.close(4403, "Computadora no autorizada"); }
      const old = hosts.get(id);
      if (!old && hosts.size >= L.hosts) return ws.close(4429, "Puente lleno");
      old?.ws.close(4409, "Conectada desde otro sitio");
      const h = { ws, phones: new Map(), next: 1 };
      hosts.set(id, h);
      log("computadora conectada", short(id));
      ws.send(JSON.stringify({ t: "ready", id }));
      ws.on("message", (data, bin) => {
        spend(ws, data.length);
        if (!bin) { try { const m = JSON.parse(data.toString()); if (m.t === "close") h.phones.get(m.c)?.close(4000, "Cerrada por la computadora"); } catch { ws.close(1008); } return; }
        if (data.length < 5) return;
        const phone = h.phones.get(data.readUInt32BE(0));
        if (!phone || phone.readyState !== phone.OPEN) return;
        if (phone.bufferedAmount > L.buffer) return void phone.close(4408, "Conexión demasiado lenta");
        phone.send(data.subarray(4), { binary: true });
      });
      ws.once("close", () => {
        if (hosts.get(id) === h) hosts.delete(id);
        for (const p of h.phones.values()) p.close(4404, "Computadora desconectada");
        log("computadora desconectada", short(id));
      });
    });
  }

  function onPhone(ws, _req, u) {
    const id = u.searchParams.get("host") ?? "", h = hosts.get(id);
    if (!h) return ws.close(4404, "Computadora desconectada");
    if (h.phones.size >= L.phonesPerHost) return ws.close(4429, "Demasiados celulares conectados");
    const c = h.next = (h.next % 0xffffffff) + 1;
    h.phones.set(c, ws);
    const ctl = (o) => { if (h.ws.readyState === h.ws.OPEN) h.ws.send(JSON.stringify(o)); };
    ctl({ t: "open", c });
    ws.on("message", (data, bin) => {
      if (!bin) return ws.close(1003);
      spend(ws, data.length);
      if (h.ws.readyState !== h.ws.OPEN) return;
      if (h.ws.bufferedAmount > L.buffer) return void ws.close(4408, "Conexión demasiado lenta");
      const head = Buffer.alloc(4); head.writeUInt32BE(c);
      h.ws.send(Buffer.concat([head, data]));
    });
    ws.once("close", () => { h.phones.delete(c); ctl({ t: "close", c }); });
  }

  const beat = setInterval(() => {
    for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
    const now = Date.now(); for (const [ip, a] of attempts) if (now - a.t > 60_000) attempts.delete(ip);
  }, L.pingMs);
  return {
    server, hosts,
    close: () => new Promise((r) => { clearInterval(beat); for (const ws of wss.clients) ws.terminate(); server.close(() => r()); server.closeAllConnections(); }),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const E = process.env, here = path.dirname(fileURLToPath(import.meta.url));
  const dist = path.resolve(E.CELYN_RELAY_DIST ?? path.join(here, "../app/dist"));
  if (!fs.existsSync(path.join(dist, "remote.html"))) { console.error(`Falta la interfaz compilada en ${dist}: ejecuta npm run build`); process.exit(1); }
  const relay = createRelay({
    dist, trustProxy: E.CELYN_RELAY_TRUST_PROXY === "1",
    allow: (E.CELYN_RELAY_ALLOW ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    log: (...a) => console.log(new Date().toISOString(), ...a),
  });
  const port = Number(E.CELYN_RELAY_PORT ?? 8787), host = E.CELYN_RELAY_BIND ?? "127.0.0.1";
  relay.server.listen(port, host, () => console.log(`Puente de Celyn en http://${host}:${port}`));
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => relay.close().then(() => process.exit(0)));
}
