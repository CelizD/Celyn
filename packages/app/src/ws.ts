type Handler = (msg: any) => void;

const CHUNK = 32 * 1024;

class Socket {
  private ws!: WebSocket;
  private handlers = new Map<string, Handler>();
  private commandHandler: Handler = () => {};
  private queue: Record<string, any>[] = [];
  private onOpen: Array<() => void> = [];

  private attempts = 0;
  private down = false;
  private retry: number | undefined;
  private banner: HTMLElement | null = null;
  private downTimer: number | undefined;
  private statusFns: Array<(up: boolean) => void> = [];

  constructor() { this.connect(); }

  /** Aviso visible cuando se pierde la conexión con el daemon (se muestra tras 1,5 s para no parpadear al recargar) */
  private showDown() {
    if (this.down) return;
    this.down = true;
    this.downTimer = window.setTimeout(() => {
      this.downTimer = undefined;
      const b = document.createElement("div");
      b.id = "conn-banner"; b.setAttribute("role", "status"); b.setAttribute("aria-live", "polite");
      b.innerHTML = `<span class="msg"></span> <button type="button">Reintentar ahora</button>`;
      b.querySelector("button")!.onclick = () => { this.attempts = 0; this.connect(); };
      document.body.append(b);
      this.banner = b; this.paintBanner();
    }, 1500);
    this.statusFns.forEach((f) => f(false));
  }
  private paintBanner() {
    const m = this.banner?.querySelector(".msg");
    if (m) m.textContent = `Sin conexión con el daemon de Celyn. Reintentando… (intento ${this.attempts}). Tus terminales siguen vivas en el daemon.`;
  }
  private hideDown() {
    this.down = false;
    clearTimeout(this.downTimer); this.downTimer = undefined;
    if (this.banner) { this.banner.remove(); this.banner = null; }
    this.statusFns.forEach((f) => f(true));
  }
  /** Notifica cambios de conexión (true = conectado) */
  onStatus(f: (up: boolean) => void) { this.statusFns.push(f); }

  private connect() {
    clearTimeout(this.retry);
    const proto = location.protocol === "https:" ? "wss" : "ws";
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) { try { this.ws.onclose = null; this.ws.close(); } catch {} }
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onopen = () => {
      this.attempts = 0;
      if (this.down) this.hideDown();
      // primero se crean o recuperan las terminales; lo tecleado sin conexión va después (si no, el daemon lo descartaría)
      this.onOpen.forEach((f) => f());
      const q = this.queue; this.queue = [];
      q.forEach((o) => this.ws.send(JSON.stringify(o)));
    };
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "command") this.commandHandler(m);
      else this.handlers.get(m.id)?.(m);
    };
    this.ws.onclose = () => {
      this.attempts++;
      this.showDown(); this.paintBanner();
      this.retry = window.setTimeout(() => this.connect(), Math.min(10_000, 500 * 2 ** Math.min(this.attempts, 5)));
    };
  }

  send(o: { type?: string } & Record<string, any>) {
    // el daemon rechaza (y corta la conexión con) mensajes enormes: un pegado grande va en trozos, sin partir pares sustitutos
    if (o.type === "input" && o.data.length > CHUNK) {
      let n = CHUNK; const c = o.data.charCodeAt(n - 1); if (c >= 0xd800 && c < 0xdc00) n--;
      this.send({ ...o, data: o.data.slice(0, n) }); this.send({ ...o, data: o.data.slice(n) });
      return;
    }
    const last = this.queue[this.queue.length - 1];
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
    else if (o.type === "input" && last?.type === "input" && last.id === o.id && last.data.length + o.data.length <= CHUNK) last.data += o.data; // juntar lo tecleado: una ráfaga de mensajes también se rechaza
    else if (o.type !== "create" && o.type !== "resize") this.queue.push({ ...o }); // al conectar, cada terminal se crea sola con su tamaño
  }
  onCommand(h: Handler) { this.commandHandler = h; }
  subscribe(id: string, h: Handler) { this.handlers.set(id, h); }
  unsubscribe(id: string) { this.handlers.delete(id); }
  /** called on every (re)connection */
  onReconnect(f: () => void) { this.onOpen.push(f); return () => { this.onOpen = this.onOpen.filter((x) => x !== f); }; }
}

export const socket = new Socket();
