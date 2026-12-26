// Página del celular: se conecta con la computadora a través del puente y muestra sus terminales a pantalla completa
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { fromB64, inbox, phoneHandshake, type Cipher } from "../../../daemon/src/remotecrypto";
import { forget, hosts, me, remember, type Host } from "./store";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const button = (text: string, run: () => void, cls = "") => { const b = el("button", text, cls); b.type = "button"; b.onclick = run; return b; };
const footer = document.querySelector("footer")!;

// ---------- terminal ----------
let size = Number(localStorage.getItem("celyn.size")) || 13;
const term = new Terminal({ fontFamily: "ui-monospace, Menlo, monospace", fontSize: size, theme: { background: "#121214", foreground: "#F2F2F4" }, cursorBlink: true, scrollback: 5000 });
const fit = new FitAddon();
term.loadAddon(fit);
const dims = () => { try { fit.fit(); } catch {} return { cols: Math.min(500, Math.max(1, term.cols)), rows: Math.min(500, Math.max(1, term.rows)) }; };

interface Term { id: string; title: string; cwd: string; agent?: string }
let cipher: Cipher | null = null, ws: WebSocket | null = null, current: Host | null = null, view = localStorage.getItem("celyn.view") ?? "", live = false, terms: Term[] = [], ctrl = false, tries = 0, retry = 0, lastPong = 0, seq = 0;

const say = (o: unknown) => {
  const c = cipher, w = ws;
  if (!c || !w) return false;
  void c.seal(o).then((b) => { if (w.readyState === WebSocket.OPEN) w.send(b as unknown as ArrayBuffer); });
  return true;
};
const type = (d: string) => {
  if (ctrl && d.length === 1) { const c = d.toUpperCase().charCodeAt(0); if (c >= 64 && c < 96) d = String.fromCharCode(c - 64); setCtrl(false); }
  for (let i = 0; i < d.length; i += 16384) say({ t: "in", id: view, d: d.slice(i, i + 16384) });
};
term.onData((d) => { if (live) type(d); }); // durante la repetición, xterm contesta a preguntas antiguas: no se mandan

function state(text: string, on = false) { const s = $("state"); s.textContent = text; s.className = on ? "on" : ""; }
function card(title: string, text = "", ...more: Node[]) {
  live = false; footer.hidden = true; $("drawer").hidden = true; $("menu").hidden = true; $("term").hidden = true;
  const c = $("card"); c.hidden = false; c.replaceChildren(el("h1", title), el("p", text), ...more);
}

// ---------- conexión ----------
function connect(h: Host, pair?: string) {
  const n = ++seq;
  clearTimeout(retry); ws?.close(); cipher = null; live = false; current = h;
  $("title").textContent = h.name || "Celyn"; state("conectando…");
  const w = ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/phone?host=${encodeURIComponent(h.id)}`);
  w.binaryType = "arraybuffer";
  const box = inbox();
  let final = false;
  w.onmessage = (e) => { if (e.data instanceof ArrayBuffer) box.push(new Uint8Array(e.data)); };
  w.onclose = (e) => {
    box.end(new Error("cerrada"));
    if (n !== seq) return;
    cipher = null; live = false;
    if (final) return;
    const off = e.code === 4404;
    state(off ? "computadora desconectada" : "sin conexión");
    if (pair || $("term").hidden) card(off ? "Tu computadora no está conectada" : "Sin conexión", off ? "Comprueba que está encendida, con internet y con Celyn abierto. Se reintenta solo." : "Se reintenta solo.", ...choices());
    retry = window.setTimeout(() => connect(h, pair), Math.min(15_000, 1000 * 2 ** tries++));
  };
  w.onopen = async () => {
    try {
      const s = await phoneHandshake({ send: (b) => w.send(b as unknown as ArrayBuffer), next: box.next }, { hostId: h.id, hostKey: fromB64(h.key), me: await me(), hello: { name: device(), pair } });
      if (n !== seq) return;
      cipher = s.cipher; lastPong = Date.now();
      for (;;) {
        const m = await s.cipher.open(await box.next());
        if (n !== seq) return;
        if (m.t === "pending") { state("esperando permiso"); card("Aprueba este celular", "En la computadora, comprueba que aparece este mismo número y pulsa Permitir.", el("div", s.code, "code")); }
        else if (m.t === "denied") { final = true; denied(m.reason); w.close(); }
        else {
          if (m.t === "welcome") { pair = undefined; tries = 0; h.seen = Date.now(); await remember(h); }
          onMessage(m);
        }
      }
    } catch { w.close(); }
  };
}
function denied(reason: string) {
  const again = "En la computadora, abre Celyn, pulsa Ctrl+K y elige «Conectar mi celular» para sacar un código QR nuevo.";
  state(""); $("title").textContent = "Celyn";
  if (reason === "unknown" && current) void forget(current.id);
  card(reason === "rejected" ? "No se permitió el acceso" : reason === "expired" ? "El código QR ya no vale" : reason === "timeout" ? "Nadie lo aprobó a tiempo" : "Este celular no tiene acceso", again, ...choices());
}
const choices = () => [button("Mis computadoras", () => void home())];

function onMessage(m: any) {
  if (m.t === "pong") lastPong = Date.now();
  else if (m.t === "welcome") {
    state("conectado", true);
    $("card").hidden = true; $("term").hidden = false; $("menu").hidden = false; footer.hidden = false;
    say({ t: "list" });
    if (view) say({ t: "open", id: view, ...dims() }); else drawer(true);
  }
  else if (m.t === "terms") { terms = m.items; if (!$("drawer").hidden) draw(); title(); }
  else if (m.t === "screen") { view = m.id; localStorage.setItem("celyn.view", view); live = false; term.reset(); title(); }
  else if (m.t === "live") term.write("", () => { live = m.id === view; });
  else if (m.t === "out") { if (m.id === view) term.write(m.d); }
  else if (m.t === "exit" || m.t === "gone") { if (m.id !== view) return; live = false; view = ""; localStorage.removeItem("celyn.view"); term.reset(); say({ t: "list" }); drawer(true); }
  else if (m.t === "error") { term.writeln("\r\n" + m.text); drawer(false); }
}
const title = () => { $("title").textContent = terms.find((t) => t.id === view)?.title ?? current?.name ?? "Celyn"; };

// ---------- lista de terminales ----------
function drawer(open: boolean) { $("drawer").hidden = !open; $("menu").setAttribute("aria-expanded", String(open)); if (open) { draw(); say({ t: "list" }); } }
function draw() {
  const status: Record<string, string> = { working: "trabajando", waiting: "esperando tu respuesta", done: "terminado" };
  $("drawer").replaceChildren(
    button("+ Terminal nueva", () => { drawer(false); say({ t: "new", ...dims() }); }, "main"),
    ...terms.map((t) => {
      const row = el("div", "", "item"), b = button(t.title, () => { drawer(false); say({ t: "open", id: t.id, ...dims() }); }, "open");
      b.append(el("small", t.agent ? "agente · " + (status[t.agent] ?? t.agent) : t.cwd));
      if (t.id === view) b.setAttribute("aria-current", "true");
      const x = button("×", () => { if (confirm(`¿Cerrar «${t.title}»? Se detendrá lo que esté ejecutando.`)) { say({ t: "kill", id: t.id }); setTimeout(() => say({ t: "list" }), 300); } });
      x.setAttribute("aria-label", "Cerrar " + t.title);
      row.append(b, x); return row;
    }),
    button("Mis computadoras", () => void home()),
  );
}
$("menu").onclick = () => drawer($("drawer").hidden);

// ---------- teclas ----------
const app = () => term.modes.applicationCursorKeysMode;
const arrow = (c: string) => () => type((app() ? "\x1bO" : "\x1b[") + c);
const zoom = (n: number) => () => { size = Math.min(24, Math.max(8, size + n)); localStorage.setItem("celyn.size", String(size)); term.options.fontSize = size; resized(); };
const KEYS: [string, string, () => void][] = [
  ["Esc", "Escape", () => type("\x1b")], ["Tab", "Tabulador", () => type("\t")], ["Ctrl", "Control: se aplica a la siguiente letra", () => setCtrl(!ctrl)],
  ["↑", "Arriba", arrow("A")], ["↓", "Abajo", arrow("B")], ["←", "Izquierda", arrow("D")], ["→", "Derecha", arrow("C")],
  ["^C", "Control C: interrumpir", () => type("\x03")], ["⏎", "Intro", () => type("\r")], ["/", "Barra", () => type("/")], ["-", "Guion", () => type("-")], ["|", "Tubería", () => type("|")], ["~", "Virgulilla", () => type("~")],
  ["A−", "Letra más pequeña", zoom(-1)], ["A+", "Letra más grande", zoom(1)],
];
for (const [text, name, run] of KEYS) {
  const b = button(text, run); b.setAttribute("aria-label", name);
  b.addEventListener("pointerdown", (e) => e.preventDefault()); // que no se cierre el teclado
  $("keys").append(b);
}
const ctrlKey = $("keys").children[2] as HTMLElement;
function setCtrl(on: boolean) { ctrl = on; ctrlKey.setAttribute("aria-pressed", String(on)); }
setCtrl(false);
$<HTMLFormElement>("line").onsubmit = (e) => {
  e.preventDefault();
  if (!live) return; // sin conexión el texto se queda escrito
  const i = $<HTMLInputElement>("text"), v = i.value; i.value = "";
  if (ctrl && v.length === 1) type(v); else { setCtrl(false); type(v + "\r"); }
};

// ---------- tamaño y vuelta a la app ----------
let rt = 0;
function resized() { clearTimeout(rt); rt = window.setTimeout(() => { if (!$("term").hidden) { const d = dims(); if (view) say({ t: "size", ...d }); } }, 120); }
const vv = window.visualViewport;
const height = () => { document.documentElement.style.setProperty("--h", (vv?.height ?? innerHeight) + "px"); scrollTo(0, 0); resized(); };
(vv ?? window).addEventListener("resize", height); height();
setInterval(() => { if (!cipher || $("card").hidden === false) return; if (Date.now() - lastPong > 45_000) ws?.close(); else say({ t: "ping" }); }, 15_000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !current || !$("card").hidden && cipher) return;
  if (!cipher || Date.now() - lastPong > 20_000) { tries = 0; connect(current); } // al volver, el móvil suele haber cortado la conexión sin avisar
});

const device = () => { const u = navigator.userAgent; return (/iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? (/Android[^;)]*; ([^;)]+?)(?: Build|\))/.exec(u)?.[1] ?? "Android") : "Navegador") + (/CriOS|Chrome\//.test(u) ? " · Chrome" : /FxiOS|Firefox/.test(u) ? " · Firefox" : /Safari/.test(u) ? " · Safari" : ""); };

async function home() {
  seq++; clearTimeout(retry); ws?.close(); cipher = null; current = null; state("");
  $("title").textContent = "Celyn";
  const l = await hosts();
  if (!l.length) return card("Conecta tu computadora", "En la computadora, abre Celyn, pulsa Ctrl+K y elige «Conectar mi celular». Después escanea el código QR con la cámara.");
  card("Mis computadoras", "", ...l.map((h) => button(h.name, () => { tries = 0; connect(h); }, "main")),
    ...l.map((h) => button(`Olvidar «${h.name}»`, () => { if (confirm(`¿Olvidar «${h.name}» en este celular?`)) void forget(h.id).then(home); })));
}

(async () => {
  term.open($("term"));
  if (!isSecureContext || !crypto.subtle || !window.indexedDB) return card("Este navegador no sirve", "Usa un navegador actualizado y una dirección https://.");
  const q = new URLSearchParams(location.hash.slice(1)), id = q.get("h"), key = q.get("k"), pair = q.get("p");
  history.replaceState(null, "", "/"); // el código no se queda en la barra ni en el historial
  if (id && key && pair) {
    try { if (fromB64(key).length !== 65 || fromB64(id).length !== 32) throw 0; } catch { return card("Código QR incompleto", "Vuelve a escanearlo."); }
    localStorage.removeItem("celyn.view"); view = "";
    return connect({ id, key, name: (q.get("n") ?? "").slice(0, 40) || "Mi computadora", seen: 0 }, pair);
  }
  const l = await hosts();
  if (l.length === 1) connect(l[0]); else void home();
})().catch((e) => card("No se pudo abrir", String((e as Error).message)));
