type Handler = (msg: any) => void;

class Socket {
  private ws!: WebSocket;
  private handlers = new Map<string, Handler>();
  private commandHandler: Handler = () => {};
  private queue: string[] = [];
  private onOpen: Array<() => void> = [];

  private attempts = 0;
  private banner: HTMLElement | null = null;
  private downTimer: number | undefined;
  private statusFns: Array<(up: boolean) => void> = [];

  constructor() { this.connect(); }

  /** Aviso visible cuando se pierde la conexión con el daemon (se muestra tras 1,5 s para no parpadear al recargar) */
  private showDown() {
    if (this.banner || this.downTimer) return;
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
    clearTimeout(this.downTimer); this.downTimer = undefined;
    if (this.banner) { this.banner.remove(); this.banner = null; }
    this.statusFns.forEach((f) => f(true));
  }
  /** Notifica cambios de conexión (true = conectado) */
  onStatus(f: (up: boolean) => void) { this.statusFns.push(f); }

  private connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) { try { this.ws.onclose = null; this.ws.close(); } catch {} }
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onopen = () => {
      const wasDown = this.attempts > 0;
      this.attempts = 0;
      if (wasDown) this.hideDown();
      this.queue.forEach((q) => this.ws.send(q));
      this.queue = [];
      this.onOpen.forEach((f) => f());
    };
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "command") this.commandHandler(m);
      else this.handlers.get(m.id)?.(m);
    };
    this.ws.onclose = () => {
      this.attempts++;
      this.showDown(); this.paintBanner();
      setTimeout(() => this.connect(), Math.min(10_000, 500 * 2 ** Math.min(this.attempts, 5)));
    };
  }

  send(o: unknown) {
    const s = JSON.stringify(o);
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(s);
    else this.queue.push(s);
  }
  onCommand(h: Handler) { this.commandHandler = h; }
  subscribe(id: string, h: Handler) { this.handlers.set(id, h); }
  unsubscribe(id: string) { this.handlers.delete(id); }
  /** called on every (re)connection */
  onReconnect(f: () => void) { this.onOpen.push(f); }
}

export const socket = new Socket();
